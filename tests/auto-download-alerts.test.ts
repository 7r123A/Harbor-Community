import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { episodeAlerts } from "../src/lib/auto-download/alerts.ts";
import { AFTER_AIR_MS } from "../src/lib/auto-download/schedule.ts";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";

const NOW = Date.parse("2027-01-01T12:00:00Z");
const HOUR = 3_600_000;

function series(title: string, nextAirDate: number | null, patch: object = {}): any {
  return { id: title, title, nextAirDate, stop: { kind: "off" }, grabbedCount: 0, ...patch };
}

test("each waiting series gets one alert, soonest first", () => {
  const list = [
    series("Later", NOW + 2 * HOUR),
    series("Sooner", NOW + HOUR),
    series("No date", null),
    series("Already out", NOW - HOUR),
    series("Enough", NOW + HOUR, { stop: { kind: "count", value: 2, from: 0 }, grabbedCount: 2 }),
  ];
  assert.deepEqual(episodeAlerts(list, "out", NOW), [
    { at: NOW + HOUR + AFTER_AIR_MS, title: "Sooner", body: "out" },
    { at: NOW + 2 * HOUR + AFTER_AIR_MS, title: "Later", body: "out" },
  ]);
});

function mount(options: { android: boolean; background: boolean; list: any[] }) {
  const requests: any[] = [];
  const run = hookHarness("src/components/auto-download-alerts.tsx", "AutoDownloadAlerts", {
    "@tauri-apps/api/core": {
      invoke: async (_command: string, args: any) => void requests.push(args.request),
    },
    "@/lib/auto-download": { useAutoDownload: () => options.list },
    "@/lib/auto-download/alerts": {
      episodeAlerts: (list: any[], body: string) => episodeAlerts(list, body, NOW),
    },
    "@/lib/i18n": { useT: () => (text: string) => text },
    "@/lib/platform": { usesAndroidMpv: () => options.android },
    "@/lib/settings": {
      useSettings: () => ({ settings: { androidBackground: options.background } }),
    },
  });
  return { run, requests, options };
}

test("the phone is told again only when an alert changes, and cleared when switched off", async () => {
  const app = mount({ android: true, background: true, list: [series("Show", NOW + HOUR)] });
  app.run.render();
  app.options.list = [series("Show", NOW + HOUR, { lastCheckedAt: NOW })];
  app.run.render();
  await flushPromises();
  assert.equal(app.requests.length, 1);
  assert.equal(app.requests[0].group, "downloads");
  assert.equal(app.requests[0].events[0].title, "Show");
  app.options.background = false;
  app.run.render();
  await flushPromises();
  assert.deepEqual(app.requests[1], {
    action: "alarms",
    group: "downloads",
    enabled: false,
    events: [],
  });
});

test("computers and TVs set no alarm", async () => {
  const app = mount({ android: false, background: true, list: [series("Show", NOW + HOUR)] });
  app.run.render();
  await flushPromises();
  assert.equal(app.requests.length, 0);
});

test("the phone side knows the group the page sends", () => {
  const kotlin = readFileSync("src-tauri/android-phone/HarborAlarm.kt", "utf8");
  assert.match(kotlin, /listOf\([^)]*"downloads"[^)]*\)/);
});
