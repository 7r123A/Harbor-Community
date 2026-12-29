import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  homeServerAutoPreference,
  homeServerPlayFailure,
} from "../src/views/play-picker/home-server-auto.ts";
import { autoEligibleServerCopies } from "../src/lib/media-server/selectors.ts";
import type { MediaServerItem, PlayableCopy } from "../src/lib/media-server/types.ts";

test("an automatic home-server failure excludes that connection and lets selection continue", () => {
  assert.deepEqual(homeServerPlayFailure(true, "jellyfin"), {
    excludeConnectionId: "jellyfin",
    retrySelection: true,
    cancelAuto: false,
    reportError: false,
  });
});

test("an automatic failure without a connection settles the server step instead of looping", () => {
  assert.deepEqual(homeServerPlayFailure(true, null), {
    excludeConnectionId: null,
    retrySelection: false,
    cancelAuto: false,
    reportError: false,
  });
});

test("a manual home-server pick reports the failure without excluding the server", () => {
  assert.deepEqual(homeServerPlayFailure(false, "jellyfin"), {
    excludeConnectionId: null,
    retrySelection: false,
    cancelAuto: true,
    reportError: true,
  });
});

test("a preferred server excluded for this picker no longer blocks another active copy", () => {
  assert.deepEqual(homeServerAutoPreference("preferred", ["preferred", "other"]), {
    preferredMediaServerId: null,
  });
  assert.deepEqual(homeServerAutoPreference("preferred", ["other"]), {
    preferredMediaServerId: "preferred",
  });
  assert.deepEqual(homeServerAutoPreference(null, ["other"]), {
    preferredMediaServerId: null,
  });
});

test("automatic server copies ignore a guessed IMDb id without a direct title match", () => {
  const copy = (itemId: string) =>
    ({
      key: `jellyfin:${itemId}`,
      category: "home-server",
      label: itemId,
      sourceLabel: "Jellyfin",
      connectionId: "jellyfin",
      itemId,
      version: { id: "v1", directPlayable: true },
    }) as unknown as PlayableCopy;
  const item = (id: string, identity: Record<string, unknown>) =>
    ({
      id,
      connectionId: "jellyfin",
      kind: "movie",
      title: id,
      identity,
      versions: [],
    }) as unknown as MediaServerItem;
  const copies = [copy("tmdb-match"), copy("imdb-only")];
  const items = [item("tmdb-match", { tmdbId: 100 }), item("imdb-only", { imdbId: "tt999" })];
  assert.deepEqual(
    autoEligibleServerCopies(copies, items, "tmdb:movie:100", "tt999", false).map((c) => c.itemId),
    ["tmdb-match"],
  );
  assert.deepEqual(
    autoEligibleServerCopies(copies, items, "tmdb:movie:100", "tt999", true).map((c) => c.itemId),
    ["tmdb-match", "imdb-only"],
  );
  assert.deepEqual(autoEligibleServerCopies(copies, items, "kitsu:42", "tt999", false), []);
  assert.deepEqual(
    autoEligibleServerCopies(copies, items, "kitsu:42", "tt999", true).map((c) => c.itemId),
    ["tmdb-match", "imdb-only"],
  );
  assert.deepEqual(
    autoEligibleServerCopies(copies, items, "tt1234567", "tt999", false).map((c) => c.itemId),
    ["tmdb-match", "imdb-only"],
  );
});

test("the picker passes automatic server failures into source selection", () => {
  const picker = readFileSync(new URL("../src/views/play-picker.tsx", import.meta.url), "utf8");
  assert.match(picker, /excludeConnectionIds: excludedServerIds/);
  assert.match(picker, /setFailedHomeServerIds\(\(ids\) =>/);
  assert.match(picker, /homeServerPlayFailure\(auto, copy\.connectionId\)/);
  assert.match(picker, /autoEligibleServerCopies\(/);
  assert.match(picker, /autoHomeServerCopies,/);
  assert.match(picker, /setHomeServerSettledKey\(outcome\.retrySelection \? null : scopeKey\)/);
  assert.match(
    picker,
    /homeServerAutoPreference\(settings\.preferredMediaServerId, excludedServerIds\)/,
  );
});
