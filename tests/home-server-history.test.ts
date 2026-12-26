import assert from "node:assert/strict";
import test from "node:test";
import {
  capturePlaybackActor,
  latestActualPlaybackForMeta,
  recordActualPlayback,
  type ActualPlayback,
} from "../src/lib/playback-history.ts";
import type { PlayerSrc } from "../src/lib/view.tsx";

const values = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  },
});

function activeProfile(id: string) {
  values.set(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: id, profiles: [{ id: "one", isPrimary: true }, { id: "two" }] }),
  );
}

function fixture(args: {
  id: string;
  episode: number;
  playedAt: number;
  completed?: boolean;
  server?: string;
}): ActualPlayback {
  const actor = capturePlaybackActor();
  const homeServer = args.server
    ? ({
        connectionId: args.server,
        itemId: `item-${args.episode}`,
        versionId: "version-1",
        quality: "original",
      } as const)
    : undefined;
  const src = {
    meta: { id: "tt-home-history", type: "series", name: "Fixture Show" },
    episode: { season: 1, episode: args.episode },
    url: homeServer ? "https://server.invalid/video" : "https://cdn.example/video",
    title: "Fixture Show",
    ...(homeServer
      ? { homeServer }
      : { streamRef: { addonId: "addon", infoHash: "abc", fileIdx: args.episode } }),
  } as unknown as Omit<PlayerSrc, "continuation">;
  return {
    id: args.id,
    actor,
    playedAt: args.playedAt,
    positionMs: args.completed ? 0 : 45_000,
    durationMs: 100_000,
    completed: args.completed === true,
    src,
  };
}

test("latest actual playback for a title follows the newest source across episodes and profiles", () => {
  values.clear();
  activeProfile("one");
  assert.equal(latestActualPlaybackForMeta("tt-home-history"), null);
  const now = Date.now();
  const at = (offset: number) => now - 60_000 + offset;

  assert.equal(
    recordActualPlayback(
      fixture({ id: "one-e1", episode: 1, playedAt: at(1_000), server: "jellyfin" }),
    ),
    true,
  );
  assert.equal(
    latestActualPlaybackForMeta("tt-home-history")?.src.homeServer?.connectionId,
    "jellyfin",
  );

  // A newer online session replaces the server hint instead of searching for the last server session.
  assert.equal(
    recordActualPlayback(
      fixture({ id: "one-e2", episode: 2, playedAt: at(2_000), server: undefined }),
    ),
    true,
  );
  const online = latestActualPlaybackForMeta("tt-home-history");
  assert.equal(online?.id, "one-e2");
  assert.equal(online?.src.homeServer, undefined);

  // A finished server episode is still the latest observation for the next-episode card.
  assert.equal(
    recordActualPlayback(
      fixture({
        id: "one-e3",
        episode: 3,
        playedAt: at(3_000),
        completed: true,
        server: "jellyfin",
      }),
    ),
    true,
  );
  const completed = latestActualPlaybackForMeta("tt-home-history");
  assert.equal(completed?.id, "one-e3");
  assert.equal(completed?.completed, true);
  assert.equal(completed?.src.homeServer?.connectionId, "jellyfin");

  // Another profile never sees profile one's history.
  activeProfile("two");
  assert.equal(latestActualPlaybackForMeta("tt-home-history"), null);
  assert.equal(
    recordActualPlayback(
      fixture({ id: "two-e1", episode: 1, playedAt: at(1_500), server: "plex" }),
    ),
    true,
  );
  assert.equal(
    latestActualPlaybackForMeta("tt-home-history")?.src.homeServer?.connectionId,
    "plex",
  );

  activeProfile("one");
  assert.equal(latestActualPlaybackForMeta("tt-home-history")?.id, "one-e3");
});
