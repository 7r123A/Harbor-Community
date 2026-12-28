import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { AutoDlSeries } from "../src/lib/auto-download.ts";
import {
  AFTER_AIR_MS,
  CHECK_INTERVAL_MS,
  NEW_SERIES_MS,
  RETRY_FOR_MS,
  RETRY_MS,
  nextCheckAt,
} from "../src/lib/auto-download/schedule.ts";
import { hookHarness, flushPromises } from "./helpers/hook-harness.ts";

const NOW = Date.parse("2027-01-01T12:00:00Z");
const HOUR = 3_600_000;

function series(patch: Partial<AutoDlSeries> = {}): AutoDlSeries {
  return {
    id: "tt1",
    title: "Fixture",
    type: "series",
    addedAt: 0,
    allowP2p: false,
    maxHeight: null,
    stop: { kind: "off" },
    lastCheckedAt: NOW,
    lastGrabbed: null,
    grabbedCount: 0,
    grabbedKeys: [],
    nextAirDate: null,
    airedAt: null,
    imdbId: "tt1",
    lastError: null,
    ...patch,
  };
}

test("without a known air date the check stays on the normal interval", () => {
  assert.equal(nextCheckAt([], NOW), NOW + CHECK_INTERVAL_MS);
  assert.equal(nextCheckAt([series()], NOW), NOW + CHECK_INTERVAL_MS);
});

test("the soonest episode decides, but never later than the normal interval", () => {
  const list = [
    series({ nextAirDate: NOW + 3 * HOUR }),
    series({ nextAirDate: NOW + HOUR }),
    series({ nextAirDate: NOW + 90 * HOUR }),
  ];
  assert.equal(nextCheckAt(list, NOW), NOW + HOUR + AFTER_AIR_MS);
  assert.equal(nextCheckAt([list[2]], NOW), NOW + CHECK_INTERVAL_MS);
});

test("a check between the air time and its margin does not lose the episode", () => {
  const air = NOW - AFTER_AIR_MS / 2;
  assert.equal(nextCheckAt([series({ nextAirDate: air })], NOW), air + AFTER_AIR_MS);
});

test("a new episode without a source is tried every hour for a day", () => {
  const waiting = { lastError: "no sources found", airedAt: NOW - 2 * HOUR };
  assert.equal(nextCheckAt([series(waiting)], NOW), NOW + RETRY_MS);
  assert.equal(
    nextCheckAt([series({ ...waiting, lastError: null })], NOW),
    NOW + CHECK_INTERVAL_MS,
  );
  assert.equal(
    nextCheckAt([series({ ...waiting, airedAt: NOW - RETRY_FOR_MS })], NOW),
    NOW + CHECK_INTERVAL_MS,
  );
});

test("an air date that passed while the episode list could not load is tried again", () => {
  const failed = series({ lastError: "couldn't load episodes", nextAirDate: NOW - HOUR });
  assert.equal(nextCheckAt([failed], NOW), NOW + RETRY_MS);
});

test("a series that was never checked goes first, one at its limit never counts", () => {
  assert.equal(nextCheckAt([series({ lastCheckedAt: null })], NOW), NOW + NEW_SERIES_MS);
  const full = series({
    nextAirDate: NOW + HOUR,
    stop: { kind: "count", value: 2, from: 1 },
    grabbedCount: 3,
  });
  assert.equal(nextCheckAt([full], NOW), NOW + CHECK_INTERVAL_MS);
});

function runner(t: any, list: AutoDlSeries[]) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: NOW });
  const nav = { onLine: true };
  const checks: number[] = [];
  const events: Record<string, () => void> = {};
  const target = {
    addEventListener: (name: string, fn: () => void) => (events[name] = fn),
    removeEventListener: (name: string) => delete events[name],
  };
  const harness = hookHarness(
    "src/lib/auto-download/runner.ts",
    "useAutoDownloadRunner",
    {
      "@/lib/auto-download": {
        autoDlList: () => list,
        isAutoDownloaded: () => true,
        recordGrab() {},
        updateAutoDownload: (id: string, patch: Partial<AutoDlSeries>) => {
          list = list.map((s) => (s.id === id ? { ...s, ...patch } : s));
        },
      },
      "@/lib/cinemeta": {
        narrowMediaType: (type: string) => type,
        meta: async () => (checks.push(Date.now()), { id: "tt1", videos: [] }),
      },
      "@/lib/download/downloads-store": {},
      "@/lib/meta-resource": { resolveMeta: async () => null },
      "@/lib/providers/tmdb/tmdb-imdb-resolve": {},
      "./context": { gatherContext: async () => ({ settings: {} }), readAuthKey: () => null },
      "./episodes": { eligibleEpisodes: () => [], grabKey: () => "", nextUnairedDate: () => null },
      "./resolve": {},
      "./schedule": { limitReached: () => false, nextCheckAt },
    },
    {
      navigator: nav,
      document: target,
      window: {
        ...target,
        setInterval: (fn: () => void, ms: number) => setInterval(fn, ms),
        clearInterval: (id: any) => clearInterval(id),
      },
    },
  );
  harness.render();
  const pass = async (ms: number) => {
    t.mock.timers.tick(ms);
    await flushPromises();
    t.mock.timers.tick(1000);
    await flushPromises();
  };
  return { harness, checks, events, nav, pass, list: () => list };
}

test("the runner checks soon after start and again when the episode has aired", async (t) => {
  const air = NOW + 2 * HOUR;
  const run = runner(t, [series({ nextAirDate: air })]);
  await run.pass(30_000);
  assert.equal(run.checks.length, 1);
  run.list()[0].nextAirDate = air;
  await run.pass(HOUR);
  assert.equal(run.checks.length, 1);
  await run.pass(HOUR + AFTER_AIR_MS);
  assert.equal(run.checks.length, 2);
  assert.equal(run.list()[0].airedAt, air);
  run.harness.unmount();
});

test("after sleep the runner catches up on the first event, once there is a network", async (t) => {
  const run = runner(t, [series()]);
  await run.pass(30_000);
  t.mock.timers.setTime(NOW + 20 * HOUR);
  const before = run.checks.length;
  run.nav.onLine = false;
  run.events.visibilitychange();
  await flushPromises();
  assert.equal(run.checks.length, before);
  run.nav.onLine = true;
  run.events.online();
  await flushPromises();
  assert.equal(run.checks.length, before + 1);
  run.harness.unmount();
});
