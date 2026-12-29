import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { episodeAlerts, inTheMorning } from "../src/lib/auto-download/alerts.ts";
import * as platform from "../src/lib/platform.ts";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";

/** By the clock of the phone: nobody is told at night, wherever this runs. */
const NOW = new Date(2027, 0, 1, 12).getTime();
const HOUR = 3_600_000;
/** An alert comes when the episode has also ended on TV. */
const ENDED = 2 * HOUR;

function series(title: string, nextAirDate: number | null, patch: object = {}): any {
  return {
    id: title,
    title,
    nextAirDate,
    laterAirDates: [],
    airedAt: null,
    waiting: false,
    stop: { kind: "off" },
    grabbedCount: 0,
    ...patch,
  };
}

test("each waiting series gets one alert, soonest first", () => {
  const list = [
    series("Later", NOW + 2 * HOUR),
    series("Sooner", NOW + HOUR),
    series("No date", null),
    series("Already out", NOW - 3 * HOUR),
    series("Enough", NOW + HOUR, { stop: { kind: "count", value: 2, from: 0 }, grabbedCount: 2 }),
  ];
  assert.deepEqual(episodeAlerts(list, "out", NOW), [
    {
      at: NOW + HOUR + ENDED,
      title: "Sooner",
      body: "out",
      deepLink: "harbor://detail/series/Sooner",
    },
    {
      at: NOW + 2 * HOUR + ENDED,
      title: "Later",
      body: "out",
      deepLink: "harbor://detail/series/Later",
    },
  ]);
});

test("a date without a time is announced after the evening in New York", () => {
  const midnight = Date.parse("2027-01-02T00:00:00Z");
  const told = (evening: string) => inTheMorning(Date.parse(evening) + ENDED);
  const at = (patch: object) => episodeAlerts([series("Show", null, patch)], "", NOW)[0]?.at;
  assert.equal(at({ nextAirDate: midnight }), told("2027-01-03T02:00:00Z"));
  const passed = { airedAt: midnight - 24 * HOUR };
  assert.equal(at({ ...passed, waiting: true }), told("2027-01-02T02:00:00Z"));
  assert.equal(at(passed), undefined);
});

test("nobody is told at night, but the next morning", () => {
  const local = (day: number, hour: number, minute = 0) =>
    new Date(2027, 0, day, hour, minute).getTime();
  const told = (air: number) => episodeAlerts([series("Show", air)], "", NOW)[0].at;
  assert.equal(told(local(2, 3)), local(2, 9), "nine in the evening in New York, in Germany");
  assert.equal(told(local(2, 21)), local(3, 9), "on TV here in the evening");
  assert.equal(told(local(2, 19, 59)), local(2, 21, 59));
  assert.equal(told(local(2, 20)), local(3, 9));
  assert.equal(told(local(2, 7)), local(2, 9));
  assert.equal(told(local(2, 9)), local(2, 11), "a streaming service in the morning");
  assert.equal(told(local(31, 23)), new Date(2027, 1, 1, 9).getTime());
});

test("the episodes after the next one are announced too, up to the limit", () => {
  const dates = { laterAirDates: [NOW + 2 * HOUR, NOW + 3 * HOUR] };
  const count = (patch: object) =>
    episodeAlerts([series("Show", NOW + HOUR, { ...dates, ...patch })], "", NOW).length;
  assert.equal(count({}), 3);
  assert.equal(count({ stop: { kind: "count", value: 3, from: 4 }, grabbedCount: 5 }), 2);
});

/** The real platform.ts, as it answers on Android with or without the mark of the TV build. */
function android(tvBuild: boolean) {
  const globals: any = globalThis;
  const internals = { platform: "android" };
  globals.window = Object.assign(globals.window ?? {}, {
    __TAURI_INTERNALS__: {},
    __TAURI_OS_PLUGIN_INTERNALS__: internals,
  });
  globals.document = {
    documentElement: {
      dataset: {},
      hasAttribute: (name: string) => tvBuild && name === "data-harbor-tv-build",
    },
  };
  return platform;
}

function mount(options: { platform?: object; background: boolean; list: any[] }) {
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
    "@/lib/platform": options.platform ?? {
      usesAndroidMpv: () => false,
      isAndroidTv: () => false,
    },
    "@/lib/settings": {
      useSettings: () => ({ settings: { androidBackground: options.background } }),
    },
  });
  return { run, requests, options };
}

test("the phone is told again only when an alert changes, and cleared when switched off", async () => {
  const app = mount({
    platform: android(false),
    background: true,
    list: [series("Show", NOW + HOUR)],
  });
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
  const list = [series("Show", NOW + HOUR)];
  const tv = android(true);
  assert.equal(tv.usesAndroidMpv(), true);
  for (const app of [
    mount({ background: true, list }),
    mount({ platform: tv, background: true, list }),
  ]) {
    app.run.render();
    await flushPromises();
    assert.equal(app.requests.length, 0);
  }
});

test("the phone side knows the group the page sends", () => {
  const kotlin = readFileSync("src-tauri/android-phone/HarborAlarm.kt", "utf8");
  assert.match(kotlin, /listOf\([^)]*"downloads"[^)]*\)/);
});
