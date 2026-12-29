import assert from "node:assert/strict";
import test from "node:test";

const DAY = 86_400_000;
const memory = new Map<string, string>([
  // TMDB ids are known to belong to an IMDb id, but not always the other way round.
  [
    "harbor.tmdb.imdb.v1",
    JSON.stringify({ "tmdb:movie:1": "tt0000001", "tmdb:movie:2": "tt0000002" }),
  ],
  ["harbor.imdb.tmdb.v1", JSON.stringify({ tt0000003: "tmdb:tv:3" })],
  [
    "harbor.player.prefs.v1",
    JSON.stringify({
      "tmdb:movie:2": { rate: 1.5, audioLang: "ja", updatedAt: Date.now() - 2 * DAY },
      tt0000002: { rate: 1.25, updatedAt: Date.now() - DAY },
    }),
  ],
]);
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
  },
});

const { clearPlayerPrefs, readPlayerPrefs, writePlayerPrefs } =
  await import("../src/lib/player-prefs.ts");
const stored = () => JSON.parse(memory.get("harbor.player.prefs.v1") ?? "{}");

test("a title keeps its player choices when it opens under its other id", () => {
  writePlayerPrefs("tmdb:movie:1", { rate: 1.75, subsOff: true });
  assert.equal(readPlayerPrefs("tt0000001")?.rate, 1.75);
  assert.equal(readPlayerPrefs("tt0000001")?.subsOff, true);

  writePlayerPrefs("tmdb:tv:3", { audioLang: "ko" });
  assert.equal(readPlayerPrefs("tt0000003")?.audioLang, "ko");
  writePlayerPrefs("tt0000003", { rate: 2 });
  assert.equal(readPlayerPrefs("tmdb:tv:3")?.rate, 2);
  assert.equal(readPlayerPrefs("tmdb:tv:3")?.audioLang, "ko");

  assert.equal(readPlayerPrefs("tt0000009"), null, "other titles are left alone");
});

test("going back to the default speed counts for both ids", () => {
  writePlayerPrefs("tmdb:movie:1", { rate: 1.75 });
  writePlayerPrefs("tt0000001", { rate: undefined });
  assert.equal(readPlayerPrefs("tmdb:movie:1")?.rate, undefined);
  assert.equal(stored()["tmdb:movie:1"], undefined, "no old entry comes back after a restart");
});

test("the newest choice wins when both ids were saved before", () => {
  for (const id of ["tmdb:movie:2", "tt0000002"]) {
    assert.equal(readPlayerPrefs(id)?.rate, 1.25);
    assert.equal(readPlayerPrefs(id)?.audioLang, "ja");
  }
  clearPlayerPrefs("tt0000002");
  assert.equal(readPlayerPrefs("tmdb:movie:2"), null);
});
