import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { AutoDlSeries } from "../src/lib/auto-download.ts";
import {
  AFTER_AIR_MS,
  CHECK_INTERVAL_MS,
  MIN_GAP_MS,
  RETRY_FOR_DATE_MS,
  RETRY_FOR_MS,
  RETRY_MS,
  dueSeries,
  limitReached,
  missingEpisodes,
  nextCheckAt as checkAt,
  seriesCheckAt,
} from "../src/lib/auto-download/schedule.ts";
import { hookHarness, flushPromises } from "./helpers/hook-harness.ts";
import { loadSource } from "./helpers/load-source.ts";

const NOW = Date.parse("2027-01-01T12:00:00Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const nextCheckAt = (list: AutoDlSeries[], now: number) => checkAt(list, now, now);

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
    laterAirDates: [],
    airedAt: null,
    waiting: false,
    imdbId: "tt1",
    lastError: null,
    ...patch,
  };
}

test("without a known air date the check stays on the normal interval", () => {
  assert.equal(nextCheckAt([], NOW), Infinity);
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
  const waiting = { waiting: true, airedAt: NOW - 2 * HOUR };
  assert.equal(nextCheckAt([series(waiting)], NOW), NOW + RETRY_MS);
  assert.equal(nextCheckAt([series({ ...waiting, waiting: false })], NOW), NOW + CHECK_INTERVAL_MS);
  assert.equal(
    nextCheckAt([series({ ...waiting, airedAt: NOW - RETRY_FOR_MS })], NOW),
    NOW + CHECK_INTERVAL_MS,
  );
});

test("an air date that passed while the episode list could not load is tried again", () => {
  const failed = series({ lastError: "couldn't load episodes", nextAirDate: NOW - HOUR });
  assert.equal(nextCheckAt([failed], NOW), NOW + RETRY_MS);
});

test("a known next episode does not stop the hourly retry", () => {
  const weekly = series({ waiting: true, airedAt: NOW - HOUR, nextAirDate: NOW + 7 * DAY });
  assert.equal(nextCheckAt([weekly], NOW), NOW + RETRY_MS);
  assert.equal(
    nextCheckAt([{ ...weekly, nextAirDate: NOW + HOUR / 3 }], NOW),
    NOW + HOUR / 3 + AFTER_AIR_MS,
  );
});

test("a date without a time is retried for longer", () => {
  const midnight = Date.parse("2026-12-31T00:00:00Z");
  const waiting = series({ waiting: true, airedAt: midnight });
  assert.equal(nextCheckAt([waiting], NOW), NOW + RETRY_MS);
  const later = midnight + RETRY_FOR_DATE_MS;
  assert.equal(
    nextCheckAt([{ ...waiting, lastCheckedAt: later }], later),
    later + CHECK_INTERVAL_MS,
  );
});

test("only the series that are due are checked, the longest waiting first", () => {
  const list = [
    series({ id: "idle" }),
    series({ id: "air", nextAirDate: NOW - AFTER_AIR_MS, lastCheckedAt: NOW - HOUR }),
    series({ id: "old", lastCheckedAt: NOW - 7 * HOUR }),
  ];
  assert.deepEqual(
    dueSeries(list, NOW).map((s) => s.id),
    ["old", "air"],
  );
});

test("a series that was never checked goes first, one at its limit never counts", () => {
  assert.equal(nextCheckAt([series({ lastCheckedAt: null })], NOW), NOW + MIN_GAP_MS);
  const full = series({
    nextAirDate: NOW + HOUR,
    stop: { kind: "count", value: 2, from: 1 },
    grabbedCount: 3,
  });
  assert.equal(nextCheckAt([full], NOW), Infinity);
});

type Video = { season: number; episode: number; released: string };
type Show = { videos: Video[]; ready?: Record<number, number>; hang?: boolean };

const video = (episode: number, at: number): Video => ({
  season: 1,
  episode,
  released: new Date(at).toISOString(),
});

function runner(
  t: any,
  list: AutoDlSeries[],
  shows: Record<string, Show> = {},
  { phone = false, onLine = true } = {},
) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: NOW });
  const nav = { onLine };
  const checks: Array<{ id: string; at: number }> = [];
  const saved: Array<{ key: string; at: number }> = [];
  const events: Record<string, () => void> = {};
  const target = {
    addEventListener: (name: string, fn: () => void) => (events[name] = fn),
    removeEventListener: (name: string) => delete events[name],
  };
  const downloads: { failing: boolean } = { failing: false };
  const episodes = loadSource("src/lib/auto-download/episodes.ts", {
    "@/lib/download/downloads-store": { activeDownloadFor: () => null },
  });
  const patch = (id: string, change: Partial<AutoDlSeries>) => {
    list = list.map((s) => (s.id === id ? { ...s, ...change } : s));
  };
  const harness = hookHarness(
    "src/lib/auto-download/runner.ts",
    "useAutoDownloadRunner",
    {
      "@/lib/auto-download": {
        autoDlList: () => list,
        isAutoDownloaded: () => true,
        recordGrab: (id: string, key: string) => {
          saved.push({ key, at: Date.now() });
          const entry = list.find((s) => s.id === id)!;
          patch(id, { grabbedKeys: [...entry.grabbedKeys, key] });
        },
        updateAutoDownload: patch,
      },
      "@/lib/cinemeta": {
        narrowMediaType: (type: string) => type,
        meta: async (_type: string, id: string) => {
          checks.push({ id, at: Date.now() });
          if (shows[id]?.hang) await new Promise(() => {});
          return { id, videos: shows[id]?.videos ?? [] };
        },
      },
      "@/lib/download/downloads-store": {
        enqueueDownload: async () => {
          if (downloads.failing) throw new Error("disk full");
        },
      },
      "@/lib/platform": { usesAndroidMpv: () => phone, isAndroidTv: () => false },
      "@/lib/meta-resource": { resolveMeta: async () => null },
      "@/lib/providers/tmdb/tmdb-imdb-resolve": {},
      "./context": { gatherContext: async () => ({ settings: {} }), readAuthKey: () => null },
      "./episodes": episodes,
      "./resolve": {
        resolveBestDownload: async (meta: { id: string }, ep: { episode: number }) =>
          Date.now() >= (shows[meta.id].ready?.[ep.episode] ?? 0) ? { label: "", url: "" } : null,
      },
      "./schedule": {
        MIN_GAP_MS,
        dueSeries,
        limitReached,
        missingEpisodes,
        nextCheckAt: checkAt,
        seriesCheckAt,
      },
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
    for (let left = ms; left > 0; left -= 30_000) {
      t.mock.timers.tick(Math.min(left, 30_000));
      await flushPromises();
    }
  };
  const remove = (id: string) => {
    list = list.filter((s) => s.id !== id);
  };
  return { harness, checks, saved, downloads, events, nav, pass, remove, list: () => list };
}

const hoursAfter = (air: number, at: number) => Math.floor((at - air) / HOUR);

test("the runner checks soon after start and again when the episode has aired", async (t) => {
  const air = NOW + 2 * HOUR;
  const run = runner(t, [series()], { tt1: { videos: [video(1, air)] } });
  await run.pass(HOUR);
  assert.equal(run.checks.length, 1);
  await run.pass(HOUR + 2 * AFTER_AIR_MS);
  assert.equal(run.checks.length, 2);
  assert.equal(run.list()[0].airedAt, air);
  assert.equal(run.saved.length, 1);
  assert.equal(run.list()[0].waiting, false);
  run.harness.unmount();
});

test("a weekly show is tried every hour until its source appears", async (t) => {
  const air = NOW + HOUR;
  const run = runner(t, [series()], {
    tt1: { videos: [video(1, air), video(2, air + 7 * DAY)], ready: { 1: air + 1.5 * HOUR } },
  });
  await run.pass(8 * HOUR);
  assert.equal(run.saved.length, 1);
  assert.equal(hoursAfter(air, run.saved[0].at), 2);
  run.harness.unmount();
});

test("of two episodes that air together, the one without a source is tried every hour", async (t) => {
  const air = NOW + HOUR;
  const run = runner(t, [series()], {
    tt1: { videos: [video(1, air), video(2, air)], ready: { 2: air + 1.5 * HOUR } },
  });
  await run.pass(8 * HOUR);
  assert.deepEqual(
    run.saved.map((s) => hoursAfter(air, s.at)),
    [0, 2],
  );
  run.harness.unmount();
});

test("an episode whose download could not start is tried again after an hour", async (t) => {
  const air = NOW + HOUR;
  const run = runner(t, [series()], { tt1: { videos: [video(1, air), video(2, air + 7 * DAY)] } });
  run.downloads.failing = true;
  await run.pass(HOUR + 2 * AFTER_AIR_MS);
  assert.equal(run.list()[0].waiting, true);
  run.downloads.failing = false;
  await run.pass(HOUR);
  assert.equal(run.saved.length, 1);
  run.harness.unmount();
});

test("the retry of one series leaves the others alone", async (t) => {
  const air = NOW + HOUR;
  const run = runner(t, [series({ id: "tt1" }), series({ id: "tt2" })], {
    tt1: { videos: [video(1, air)], ready: { 1: air + DAY } },
  });
  await run.pass(5 * HOUR);
  assert.equal(run.checks.filter((c) => c.id === "tt2").length, 1);
  assert.ok(run.checks.filter((c) => c.id === "tt1").length >= 4);
  run.harness.unmount();
});

test("a series that a cut off check did not reach comes right after it", async (t) => {
  const run = runner(
    t,
    [
      series({ id: "tt1", nextAirDate: NOW - 2 * HOUR, lastCheckedAt: NOW - 3 * HOUR }),
      series({ id: "tt2", nextAirDate: NOW - HOUR, lastCheckedAt: NOW - 2 * HOUR }),
    ],
    { tt1: { videos: [], hang: true }, tt2: { videos: [video(1, NOW - HOUR)] } },
  );
  await run.pass(10 * 60_000);
  assert.equal(run.saved.length, 1);
  assert.equal(run.checks.filter((c) => c.id === "tt1").length, 1);
  run.harness.unmount();
});

test("an episode that is out when Harbor starts on a phone is looked for within seconds", async (t) => {
  const air = NOW - HOUR;
  const later = [1, 2, 3, 4, 5].map((week) => air + week * 7 * DAY);
  const run = runner(
    t,
    [
      series({ id: "tt2", lastCheckedAt: NOW - 7 * HOUR }),
      series({ nextAirDate: air, lastCheckedAt: NOW - 7 * DAY }),
    ],
    { tt1: { videos: [video(1, air), ...later.map((at, i) => video(i + 2, at))] } },
    { phone: true },
  );
  await run.pass(4_000);
  assert.deepEqual(
    run.checks.map((c) => c.id),
    ["tt1"],
  );
  assert.equal(run.saved.length, 1);
  assert.equal(run.list()[1].nextAirDate, later[0]);
  assert.deepEqual(run.list()[1].laterAirDates, later.slice(1, 4));
  await run.pass(10 * 60_000);
  assert.deepEqual(
    run.checks.map((c) => c.id),
    ["tt1", "tt2"],
  );
  run.harness.unmount();
});

test("a computer or TV gives its network the usual time first", async (t) => {
  const air = NOW - HOUR;
  const run = runner(t, [series({ nextAirDate: air, lastCheckedAt: NOW - 7 * DAY })], {
    tt1: { videos: [video(1, air)] },
  });
  await run.pass(20_000);
  assert.equal(run.checks.length, 0);
  await run.pass(60_000);
  assert.equal(run.saved.length, 1);
  run.harness.unmount();
});

test("the rest is checked when the missing series is removed before the first check", async (t) => {
  const missing = series({ id: "tt2", nextAirDate: NOW - HOUR, lastCheckedAt: NOW - 7 * DAY });
  const run = runner(t, [series(), missing], {}, { phone: true, onLine: false });
  await run.pass(60_000);
  run.remove("tt2");
  run.nav.onLine = true;
  await run.pass(10 * 60_000);
  assert.deepEqual(
    run.checks.map((c) => c.id),
    ["tt1"],
  );
  run.harness.unmount();
});

test("after sleep the runner catches up on the first event, once there is a network", async (t) => {
  const run = runner(t, [series()]);
  await run.pass(60_000);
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
