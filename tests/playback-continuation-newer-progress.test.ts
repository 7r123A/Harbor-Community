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
