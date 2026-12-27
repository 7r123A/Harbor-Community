import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { getEpisodeProgress } from "../src/lib/episode-progress.ts";
import { setManualWatched } from "../src/lib/manual-watched.ts";
import { adoptRemoteResume, readResumeEntry, saveResumeMs } from "../src/lib/resume.ts";
import { stoppedAt, type LibraryItem } from "../src/lib/stremio.ts";

const MIN = 60_000;
const NOW = Date.parse("2026-01-10T10:00:00Z");
const LONG_AGO = NOW - 3 * 24 * 60 * MIN;
const seen = (id: string) => getEpisodeProgress(id, 1, 1, 48, null, new Set()).ratio;

test("a place from another device keeps its own time", () => {
  adoptRemoteResume("tt80", 24 * MIN, LONG_AGO, 1, 1);
  assert.deepEqual(
    [readResumeEntry("tt80", 1, 1)?.ms, readResumeEntry("tt80", 1, 1)?.t],
    [24 * MIN, LONG_AGO],
  );
});

test("an episode marked as unwatched stays so when an older place comes in", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  setManualWatched("tt90", 1, 1, false);
  t.mock.timers.setTime(NOW + MIN);
  adoptRemoteResume("tt90", 24 * MIN, LONG_AGO, 1, 1);
  assert.equal(seen("tt90"), 0);
  adoptRemoteResume("tt90", 24 * MIN, NOW + MIN / 2, 1, 1);
  assert.equal(seen("tt90"), 0.5, "watched on after the mark, on the other device");
});

test("a place without a known time never counts as new", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  setManualWatched("tt91", 1, 1, false);
  t.mock.timers.setTime(NOW + MIN);
  adoptRemoteResume("tt91", 24 * MIN, Number.NaN, 1, 1);
  assert.equal(seen("tt91"), 0);
});

test("an older place does not replace the one from here", () => {
  saveResumeMs("tt92", 30 * MIN);
  adoptRemoteResume("tt92", 5 * MIN, LONG_AGO);
  adoptRemoteResume("tt92", 5 * MIN, Number.NaN);
  assert.equal(readResumeEntry("tt92")?.ms, 30 * MIN);
});

test("editing a Stremio library entry does not make its place newer", () => {
  const item = (lastWatched: string | undefined, _mtime: unknown) =>
    ({ _id: "tt95", type: "movie", state: { lastWatched }, _mtime }) as unknown as LibraryItem;
  const iso = (t: number) => new Date(t).toISOString();
  assert.equal(stoppedAt(item(iso(LONG_AGO), iso(NOW))), LONG_AGO);
  assert.equal(stoppedAt(item(undefined, iso(NOW))), NOW);
  assert.equal(stoppedAt(item("", NOW)), NOW);
  assert.ok(Number.isNaN(stoppedAt(item(undefined, undefined))));

  // Stopped here at 80 min yesterday. The entry was edited today, its place is three days old.
  saveResumeMs(
    "tt95",
    80 * MIN,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    NOW - 24 * 60 * MIN,
  );
  adoptRemoteResume("tt95", 20 * MIN, stoppedAt(item(iso(LONG_AGO), iso(NOW))));
  assert.equal(readResumeEntry("tt95")?.ms, 80 * MIN);
});
