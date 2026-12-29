import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";

function loadTarget() {
  const source = readFileSync(
    new URL("../src/lib/media-server/playback-target.ts", import.meta.url),
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const connections = {
    current: [
      {
        id: "jellyfin",
        profileId: "p",
        provider: "jellyfin",
        name: "Jellyfin",
        origin: "http://jellyfin.local:8096",
        userId: "user",
        enabled: true,
      },
    ] as any[],
  };
  const items = {
    value: [
      {
        id: "ep-4",
        connectionId: "jellyfin",
        kind: "episode",
        title: "Episode 4",
        identity: { season: 2, episode: 4 },
        versions: [{ id: "v1", directPlayable: true }],
        updatedAt: 1,
      },
    ] as any[],
  };
  const created: any[] = [];
  const playback = {
    create: async (args: any) => {
      created.push(args);
      return {
        meta: args.meta,
        episode: args.episode,
        url: "https://jellyfin.invalid/stream?token=fresh",
        title: args.meta.name,
        homeServer: {
          connectionId: args.connection.id,
          itemId: args.item.id,
          versionId: args.versionId,
          quality: args.quality ?? "original",
        },
      };
    },
    afterCreate: null as null | (() => void),
  };
  const index = {
    hang: false,
    delayMs: 0,
    read: async () => {
      if (index.hang) return new Promise<any[]>(() => {});
      if (index.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, index.delayMs));
      return items.value;
    },
  };
  const selectors = {
    lastIdentity: null as any,
    mediaServerIdentityFor: (metaId: string, imdbId?: string | null) => {
      const tmdb = metaId.match(/^tmdb:(?:movie|tv|series):(\d+)$/);
      return {
        tmdbId: tmdb ? Number(tmdb[1]) : undefined,
        imdbId: imdbId ?? (metaId.startsWith("tt") ? metaId : undefined),
      };
    },
    matchingServerItems: (
      all: any[],
      identity: any,
      _kind: string,
      season?: number,
      ep?: number,
    ) => {
      selectors.lastIdentity = identity;
      return all.filter(
        (item) =>
          item.identity.season === season &&
          item.identity.episode === ep &&
          ((identity.tmdbId != null && item.identity.tmdbId === identity.tmdbId) ||
            (!!identity.imdbId && item.identity.imdbId === identity.imdbId)),
      );
    },
    serverPlayableCopies: (matched: any[]) =>
      matched.flatMap((item) =>
        item.versions.map((version: any) => ({
          key: `${item.connectionId}:${item.id}:${version.id}`,
          category: "home-server",
          label: version.id,
          sourceLabel: item.connectionId,
          version,
          connectionId: item.connectionId,
          itemId: item.id,
        })),
      ),
  };
  const health = {
    status: "active" as "active" | "inactive",
    calls: 0,
  };
  const deps: Record<string, unknown> = {
    "./connections": {
      mediaServerConnections: () => connections.current.map((connection) => ({ ...connection })),
    },
    "./health": {
      probeMediaServerHealth: async () => {
        health.calls += 1;
        return health.status;
      },
    },
    "./index-store": { mediaServerItems: index.read },
    "./playback": {
      createMediaServerPlayerSrc: async (args: any) => {
        const result = await playback.create(args);
        playback.afterCreate?.();
        return result;
      },
    },
    "./selectors": selectors,
  };
  const exports: any = {};
  new Function("require", "exports", code)((id: string) => {
    assert.ok(id in deps, `Unexpected module ${id}`);
    return deps[id];
  }, exports);
  return { exports, connections, items, index, playback, created, selectors, health };
}

const meta = { id: "tmdb:tv:42", type: "series", name: "Fixture Show" } as any;
const episode = { season: 2, episode: 4 } as any;

test("findHomeServerMatches bounds a hung index read and returns timed-out rejection", async () => {
  const { exports, index } = loadTarget();
  index.hang = true;
  const started = Date.now();
  await assert.rejects(
    exports.findHomeServerMatches({
      metaId: meta.id,
      episode,
      series: true,
      timeoutMs: 30,
    }),
    /took too long/,
  );
  assert.ok(Date.now() - started < 1_000);
});

test("findHomeServerMatches passes the title identity and never an episode IMDb id", async () => {
  const { exports, items, selectors } = loadTarget();
  items.value[0].identity = { tmdbId: 42, season: 2, episode: 4 };
  const byTmdb = await exports.findHomeServerMatches({
    metaId: "tmdb:series:42",
    imdbId: "tt9999999",
    episode,
    series: true,
    timeoutMs: 100,
  });
  assert.deepEqual(selectors.lastIdentity, { tmdbId: 42, imdbId: "tt9999999" });
  assert.equal(byTmdb.copies.length, 1);
  assert.equal(byTmdb.copies[0].key, "jellyfin:ep-4:v1");
  assert.equal(byTmdb.copies[0].itemId, "ep-4");

  items.value[0].identity = { imdbId: "tt-series", season: 2, episode: 4 };
  const byImdb = await exports.findHomeServerMatches({
    metaId: "kitsu:1",
    imdbId: "tt-series",
    episode: { ...episode, imdbSeason: 2, imdbEpisode: 4, imdbId: "tt-episode-4" },
    series: true,
    timeoutMs: 100,
  });
  assert.deepEqual(selectors.lastIdentity, { tmdbId: undefined, imdbId: "tt-series" });
  assert.equal(byImdb.copies.length, 1);
});

test("a timed-out prepareHomeServerSrc does not start playback when the index answers late", async () => {
  const { exports, index, playback, created } = loadTarget();
  index.delayMs = 60;
  const src = {
    meta,
    episode,
    url: "https://jellyfin.invalid/old",
    title: meta.name,
    homeServer: {
      connectionId: "jellyfin",
      itemId: "ep-4",
      versionId: "v1",
      quality: "original",
    },
  } as any;
  await assert.rejects(exports.prepareHomeServerSrc(src, 45_000, 20), /took too long/);
  await new Promise((resolve) => setTimeout(resolve, 90));
  assert.equal(created.length, 0, "the late index answer never starts a server session");
  assert.equal(playback.afterCreate, null);
});

test("disabling or reconfiguring a server during preparation cancels the prepared source", async () => {
  const { exports, connections, items, playback, created } = loadTarget();
  items.value[0].identity.tmdbId = 42;
  connections.current[0].origin = "http://jellyfin.local:8096";
  const matches = await exports.findHomeServerMatches({
    metaId: meta.id,
    episode,
    series: true,
    timeoutMs: 100,
  });
  playback.afterCreate = () => {
    connections.current[0].enabled = false;
  };
  await assert.rejects(
    exports.createHomeServerSrcForCopy({
      meta,
      episode,
      matches,
      copy: matches.copies[0],
    }),
    /no longer available/,
  );
  assert.equal(created.length, 1);

  // Re-enable and change the origin instead: the old prepared connection is still stale.
  connections.current[0].enabled = true;
  playback.afterCreate = () => {
    connections.current[0].origin = "http://other-server.local:8096";
  };
  await assert.rejects(
    exports.createHomeServerSrcForCopy({
      meta,
      episode,
      matches,
      copy: matches.copies[0],
    }),
    /no longer available/,
  );

  // prepareHomeServerSrc applies the same check while reopening an ActualPlayback.
  connections.current[0].origin = "http://jellyfin.local:8096";
  const src = {
    meta,
    episode,
    url: "https://jellyfin.invalid/old",
    title: meta.name,
    homeServer: {
      connectionId: "jellyfin",
      itemId: "ep-4",
      versionId: "v1",
      quality: "original",
    },
  } as any;
  playback.afterCreate = () => {
    connections.current[0].userId = "other-user";
  };
  await assert.rejects(exports.prepareHomeServerSrc(src, 45_000), /no longer available/);
  connections.current[0].userId = "user";
  playback.afterCreate = () => {
    connections.current[0].enabled = false;
  };
  await assert.rejects(exports.prepareHomeServerSrc(src, 45_000), /no longer available/);

  // A stale chooser match is rejected before any stream request is started.
  connections.current[0].enabled = true;
  playback.afterCreate = null;
  const stale = await exports.findHomeServerMatches({
    metaId: meta.id,
    episode,
    series: true,
    timeoutMs: 100,
  });
  connections.current[0].origin = "http://reconfigured.local:8096";
  const before = created.length;
  await assert.rejects(
    exports.createHomeServerSrcForCopy({
      meta,
      episode,
      matches: stale,
      copy: stale.copies[0],
    }),
    /no longer available/,
  );
  assert.equal(created.length, before, "no stream request is sent to the stale connection");
});

test("an anime entry lookup uses the mapped IMDb coordinates and offers no copy without them", async () => {
  const { exports, items, selectors } = loadTarget();
  items.value = [
    {
      id: "ep-s1e1",
      connectionId: "jellyfin",
      kind: "episode",
      title: "Episode 1",
      identity: { imdbId: "tt-series", season: 1, episode: 1 },
      versions: [{ id: "v1", directPlayable: true }],
      updatedAt: 1,
    },
    {
      id: "ep-s2e1",
      connectionId: "jellyfin",
      kind: "episode",
      title: "Episode 1",
      identity: { imdbId: "tt-series", season: 2, episode: 1 },
      versions: [{ id: "v2", directPlayable: true }],
      updatedAt: 1,
    },
  ];
  const mapped = await exports.findHomeServerMatches({
    metaId: "kitsu:99",
    imdbId: "tt-series",
    episode: { season: 1, episode: 1, imdbSeason: 2, imdbEpisode: 1 },
    series: true,
    timeoutMs: 100,
  });
  assert.equal(mapped.copies.length, 1);
  assert.equal(mapped.copies[0].itemId, "ep-s2e1");
  assert.equal(selectors.lastIdentity.imdbId, "tt-series");

  // Without the IMDb mapping, the entry-local season/episode must not match
  // another season's episode on the server.
  const unmapped = await exports.findHomeServerMatches({
    metaId: "kitsu:99",
    imdbId: "tt-series",
    episode: { season: 1, episode: 1 },
    series: true,
    timeoutMs: 100,
  });
  assert.equal(unmapped.copies.length, 0);
  assert.equal(unmapped.items.length, 0);
});

test("an offline server rejects both prepared copies before any stream request", async () => {
  const { exports, items, health, created } = loadTarget();
  items.value[0].identity = { tmdbId: 42, season: 2, episode: 4 };
  const matches = await exports.findHomeServerMatches({
    metaId: meta.id,
    episode,
    series: true,
    timeoutMs: 100,
  });
  health.status = "inactive";
  const src = {
    meta,
    episode,
    url: "https://jellyfin.invalid/old",
    title: meta.name,
    homeServer: {
      connectionId: "jellyfin",
      itemId: "ep-4",
      versionId: "v1",
      quality: "original",
    },
  } as any;
  await assert.rejects(exports.prepareHomeServerSrc(src, 45_000, 100), /no longer available/);
  await assert.rejects(
    exports.createHomeServerSrcForCopy({
      meta,
      episode,
      matches,
      copy: matches.copies[0],
    }),
    /no longer available/,
  );
  assert.equal(created.length, 0, "an unreachable server never receives a playback request");
  assert.ok(health.calls >= 2, "both paths probe the server health first");
});
