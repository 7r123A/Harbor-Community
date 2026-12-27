import "./_localstorage-stub";
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { continuationFor } from "../src/lib/player/continue-playback";
import type { ActualPlayback } from "../src/lib/playback-history";
import { saveResumeMs } from "../src/lib/resume";

const MINUTE = 60_000;
const PLAYED_AT = Date.parse("2026-12-20T20:00:00Z");
const LATER = PLAYED_AT + 60 * MINUTE;
const EARLIER = PLAYED_AT - 60 * MINUTE;

function played(over: Partial<ActualPlayback> = {}): ActualPlayback {
  return {
    id: "actual",
    actor: { profileId: "one", storageProfileId: "one", accountId: null },
    playedAt: PLAYED_AT,
    positionMs: 20 * MINUTE,
    durationMs: 180 * MINUTE,
    completed: false,
    src: {
      meta: { id: "tt1", type: "movie", name: "A" },
      title: "A",
      url: "https://fixture.invalid/a",
      streamRef: { infoHash: "abc" },
    },
    ...over,
  };
}

const position = (target: ActualPlayback, restart = false) =>
  continuationFor(target, target.actor, restart).positionMs;

beforeEach(() => localStorage.clear());

test("progress another app made later wins over where Harbor stopped", () => {
  saveResumeMs(
    "tt1",
    95 * MINUTE,
    undefined,
    undefined,
    undefined,
    0.53,
    "nuvio",
    undefined,
    LATER,
  );
  assert.equal(position(played()), 95 * MINUTE);
});

test("older progress from a tracker does not move the place Harbor stopped at", () => {
  saveResumeMs(
    "tt1",
    95 * MINUTE,
    undefined,
    undefined,
    undefined,
    0.53,
    "nuvio",
    undefined,
    EARLIER,
  );
  assert.equal(position(played()), 20 * MINUTE);
});

test("without any stored progress the place Harbor stopped at is used", () => {
  assert.equal(position(played()), 20 * MINUTE);
});

for (const source of ["trakt", "simkl"] as const) {
  test(`${source} percent is applied to the real runtime, not to the assumed one`, () => {
    // Half of a three hour film, stored as half of the 105 minutes assumed on import.
    saveResumeMs(
      "tt1",
      52.5 * MINUTE,
      undefined,
      undefined,
      undefined,
      0.5,
      source,
      undefined,
      LATER,
    );
    assert.equal(position(played()), 90 * MINUTE);
    assert.equal(position(played({ durationMs: 0 })), 52.5 * MINUTE);
  });
}

test("only the progress of the same episode counts", () => {
  const target = played();
  target.src.meta.type = "series";
  target.src.episode = { season: 1, episode: 2 };
  saveResumeMs("tt1", 30 * MINUTE, 1, 3, undefined, undefined, "nuvio", undefined, LATER);
  assert.equal(position(target), 20 * MINUTE);
  saveResumeMs("tt1", 40 * MINUTE, 1, 2, undefined, undefined, "nuvio", undefined, LATER);
  assert.equal(position(target), 40 * MINUTE);
});

test("a restart begins at zero whatever the trackers say", () => {
  saveResumeMs(
    "tt1",
    95 * MINUTE,
    undefined,
    undefined,
    undefined,
    0.53,
    "nuvio",
    undefined,
    LATER,
  );
  assert.equal(position(played(), true), 0);
});

function store(
  id: string,
  ms: number,
  over: { pct?: number; source?: "trakt" | "nuvio"; t?: number; ep?: [number, number] } = {},
) {
  saveResumeMs(
    id,
    ms,
    ...(over.ep ?? [undefined, undefined]),
    undefined,
    over.pct,
    over.source,
    undefined,
    over.t ?? LATER,
  );
}

test("a fraction of a millisecond never gets out, media servers refuse it", () => {
  store("tt1", 1234566.6666);
  assert.equal(position(played()), 1234567);
});

test("a stored zero is a hint for the next episode, not a place", () => {
  store("tt1", 0, { source: "nuvio" });
  assert.equal(position(played()), 20 * MINUTE);
});

test("progress of the same moment does not replace the place Harbor stopped at", () => {
  store("tt1", 95 * MINUTE, { source: "nuvio", t: PLAYED_AT });
  assert.equal(position(played()), 20 * MINUTE);
});

test("a tracker entry without a percentage keeps its milliseconds", () => {
  store("tt1", 50 * MINUTE, { source: "trakt" });
  assert.equal(position(played()), 50 * MINUTE);
});

test("a title opened under a TMDB id finds what trackers stored under its verified IMDb id", () => {
  const target = played();
  target.src.meta.id = "tmdb:movie:603";
  target.src.imdbId = "tt0133093";
  store("tt0133093", 52.5 * MINUTE, { source: "trakt", pct: 0.5 });
  assert.equal(position(target), 20 * MINUTE, "an unverified id proves nothing");
  target.src.imdbIdVerified = true;
  assert.equal(position(target), 90 * MINUTE);
  store("tmdb:movie:603", 30 * MINUTE, { t: LATER + MINUTE });
  assert.equal(position(target), 30 * MINUTE, "the newer of both wins");
  store("tmdb:movie:603", 0, { t: LATER + 2 * MINUTE });
  assert.equal(position(target), 90 * MINUTE, "a zero does not hide the other entry");
});

test("an episode is looked up under its own IMDb numbers", () => {
  const target = played();
  target.src.meta = { id: "tmdb:tv:1", type: "series", name: "A" };
  target.src.imdbId = "tt9";
  target.src.imdbIdVerified = true;
  target.src.episode = { season: 2, episode: 1 };
  store("tt9", 40 * MINUTE, { source: "nuvio", ep: [2, 1] });
  assert.equal(position(target), 20 * MINUTE, "without IMDb numbers it may be another episode");
  target.src.episode = { season: 2, episode: 1, imdbSeason: 1, imdbEpisode: 13 };
  store("tt9", 50 * MINUTE, { source: "nuvio", ep: [1, 13] });
  assert.equal(position(target), 50 * MINUTE);
});

test("what was finished elsewhere starts over instead of at the very end", () => {
  for (const pct of [0.96, 1]) {
    store("tt1", 105 * pct * MINUTE, { source: "trakt", pct });
    assert.equal(position(played()), 0);
    assert.equal(position(played({ durationMs: 0 })), 0);
  }
  store("tt1", 175 * MINUTE, { source: "nuvio" });
  assert.equal(position(played()), 0);
  store("tt1", 105 * 0.8 * MINUTE, { source: "trakt", pct: 0.8 });
  assert.equal(position(played()), 144 * MINUTE);
});
