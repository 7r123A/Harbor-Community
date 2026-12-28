import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { dismissCw } from "../src/lib/cw-dismiss.ts";
import { readResumeEntry, saveResumeMs } from "../src/lib/resume.ts";
import type { LibraryItem } from "../src/lib/stremio.ts";
import { takeStremioPlace, takeStremioPlaces } from "../src/lib/stremio-places.ts";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = Date.now();
const iso = (t: number) => new Date(t).toISOString();

type State = Partial<NonNullable<LibraryItem["state"]>>;
/** Edited just now, its place was left three days ago. */
const entry = (_id: string, type: string, state: State = {}) =>
  ({
    _id,
    type,
    name: _id,
    removed: false,
    temp: false,
    _ctime: iso(NOW - 9 * DAY),
    _mtime: iso(NOW),
    state: { timeOffset: 20 * MIN, duration: 100 * MIN, lastWatched: iso(NOW - 3 * DAY), ...state },
  }) as LibraryItem;
const stoppedHere = (id: string, at: number, season?: number, episode?: number) =>
  saveResumeMs(id, 80 * MIN, season, episode, undefined, undefined, undefined, undefined, at);
const place = (id: string, season?: number, episode?: number) => {
  const e = readResumeEntry(id, season, episode);
  return e && [e.ms / MIN, e.t];
};

const ways = {
  "the home screen": (i: LibraryItem) => takeStremioPlaces([i]),
  "the detail page": (i: LibraryItem) => takeStremioPlace(i._id, i, false),
};

beforeEach(() => localStorage.clear());

for (const [name, take] of Object.entries(ways)) {
  test(`${name}: an edited entry does not replace a newer place from here`, () => {
    stoppedHere("tt1", NOW - DAY);
    take(entry("tt1", "movie"));
    assert.deepEqual(place("tt1"), [80, NOW - DAY]);

    stoppedHere("tt2", NOW - DAY, 1, 2);
    take(entry("tt2", "series", { video_id: "tt2:1:2" }));
    assert.deepEqual(place("tt2", 1, 2), [80, NOW - DAY]);
  });

  test(`${name}: a newer place is taken with the time it was left`, () => {
    stoppedHere("tt1", NOW - 5 * DAY);
    take(entry("tt1", "movie"));
    assert.deepEqual(place("tt1"), [20, NOW - 3 * DAY]);

    take(entry("tt2", "series", { video_id: "tt2:1:2" }));
    assert.deepEqual(place("tt2", 1, 2), [20, NOW - 3 * DAY]);
  });

  test(`${name}: no place and a dismissed card store nothing`, () => {
    take(entry("tt1", "movie", { timeOffset: 0 }));
    assert.equal(place("tt1"), null);

    // Dismissals stay in memory, so each way needs an id of its own.
    const id = `tt-dismissed-${name}`;
    const dismissed = entry(id, "movie");
    dismissCw(dismissed, null);
    take(dismissed);
    assert.equal(place(id), null);
  });
}

test("the home screen reads the episode of an anime id", () => {
  takeStremioPlaces([entry("kitsu:7", "series", { video_id: "kitsu:7:4" })]);
  assert.deepEqual(place("kitsu:7", 1, 4), [20, NOW - 3 * DAY]);
});

test("the detail page stores under the opened id and leaves anime episodes alone", () => {
  takeStremioPlace("tmdb:movie:1", entry("tt1", "movie"), false);
  assert.deepEqual(place("tmdb:movie:1"), [20, NOW - 3 * DAY]);

  takeStremioPlace("tt2", entry("tt2", "series", { video_id: "tt2:1:2" }), true);
  assert.equal(place("tt2", 1, 2), null);
});
