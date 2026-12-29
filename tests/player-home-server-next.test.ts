import assert from "node:assert/strict";
import test from "node:test";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";
import { loadSource } from "./helpers/load-source.ts";
import { decidePlaybackSource } from "../src/lib/media-server/playback-policy.ts";

const meta = { id: "tmdb:tv:615", type: "series", name: "Futurama" } as const;
const episode = { season: 1, episode: 1 };
const nextEpisode = { season: 1, episode: 2, name: "The Series Has Landed" };
const connection = {
  id: "jellyfin",
  profileId: "p",
  provider: "jellyfin",
  name: "Home",
  origin: "http://127.0.0.1:18096",
  userId: "u",
  enabled: true,
  readProgress: true,
  writeProgress: false,
  fanOut: false,
  includeContinueWatching: true,
  directPlay: true,
  transcodeFallback: true,
  preferredQuality: "original",
  priority: 0,
  createdAt: 1,
  refreshInterval: "manual",
};
const item = {
  id: "ep2",
  connectionId: "jellyfin",
  libraryId: "lib",
  kind: "episode",
  title: "The Series Has Landed",
  identity: { tmdbId: 615, imdbId: "tt0149460", season: 1, episode: 2 },
  versions: [{ id: "v1", directPlayable: true }],
  updatedAt: 1,
};
const copy = {
  key: "jellyfin:ep2:v1",
  category: "home-server",
  label: "v1",
  sourceLabel: "jellyfin",
  connectionId: "jellyfin",
  itemId: "ep2",
  version: { id: "v1", directPlayable: true },
};

function helper(deps: {
  copies?: (typeof copy)[];
  items?: (typeof item)[];
  local?: { path: string }[];
  connections?: (typeof connection)[];
}) {
  const calls = { versions: [] as unknown[][], match: [] as unknown[][], create: [] as any[] };
  const api = loadSource("src/lib/local-library/episode-playback.ts", {
    "./versions": {
      findLocalEpisodeVersions: (...args: unknown[]) => {
        calls.versions.push(args);
        return deps.local ?? [];
      },
    },
    "@/lib/media-server/connections": {
      mediaServerConnections: () => deps.connections ?? [connection],
    },
    "@/lib/media-server/index-store": {
      mediaServerItems: async () => deps.items ?? [item],
    },
    "@/lib/media-server/selectors": {
      matchingServerItems: (...args: unknown[]) => {
        calls.match.push(args);
        return deps.items ?? [item];
      },
      serverPlayableCopies: () => deps.copies ?? [],
    },
    "@/lib/media-server/playback": {
      createMediaServerPlayerSrc: async (args: any) => {
        calls.create.push(args);
        return { url: "server-url", homeServer: { connectionId: "jellyfin" } };
      },
    },
    "@/lib/media-server/playback-policy": { decidePlaybackSource },
  });
  return { api, calls };
}

test("episode sources follow the current home server even when Play prefers online", async () => {
  const { api, calls } = helper({ copies: [copy], items: [item] });
  const plan = (await (api.planSeriesEpisodePlayback as any)({
    meta,
    episode: nextEpisode,
    imdbId: "tt0149460",
    settings: { playbackSourcePreference: "online", preferredMediaServerId: null },
    currentServerId: "jellyfin",
  })) as any;
  assert.equal(plan.decision.kind, "home-server");
  assert.equal(plan.decision.copy.connectionId, "jellyfin");
  assert.deepEqual(calls.versions[0], [1, 2, 615, "tt0149460"]);
  assert.deepEqual(calls.match[0], [[item], { tmdbId: 615, imdbId: "tt0149460" }, "series", 1, 2]);
});

test("episode sources fall back to configured server preference when the current server lacks the episode", async () => {
  const otherConnection = { ...connection, id: "other" };
  const otherItem = { ...item, id: "ep2-other", connectionId: "other" };
  const otherCopy = {
    ...copy,
    key: "other:ep2-other:v1",
    connectionId: "other",
    itemId: "ep2-other",
  };
  const { api, calls } = helper({
    copies: [otherCopy],
    items: [otherItem],
    connections: [connection, otherConnection],
  });
  const plan = (await (api.planSeriesEpisodePlayback as any)({
    meta,
    episode: nextEpisode,
    imdbId: "tt0149460",
    settings: { playbackSourcePreference: "home-server", preferredMediaServerId: "other" },
    currentServerId: "jellyfin",
  })) as any;
  assert.equal(plan.decision.kind, "home-server");
  assert.equal(plan.decision.copy.connectionId, "other");
  assert.equal(calls.create.length, 0);
});

test("episode source plan creates the selected server copy with the target metadata", async () => {
  const { api, calls } = helper({ copies: [copy], items: [item] });
  const plan = (await (api.planSeriesEpisodePlayback as any)({
    meta,
    episode: nextEpisode,
    imdbId: "tt0149460",
    settings: { playbackSourcePreference: "home-server", preferredMediaServerId: "jellyfin" },
  })) as any;
  const src = await (api.createServerCopyPlayerSrc as any)(plan, copy, {
    meta,
    episode: nextEpisode,
  });
  assert.equal(src.url, "server-url");
  assert.deepEqual(calls.create[0], {
    meta,
    imdbId: "tt0149460",
    episode: nextEpisode,
    connection,
    item,
    versionId: "v1",
  });
});

type Plan = {
  decision:
    | { kind: "online" }
    | { kind: "local" }
    | { kind: "home-server"; copy: typeof copy }
    | { kind: "chooser"; reason: string };
  local: { path: string }[];
  connections: unknown[];
  serverItems: unknown[];
  serverCopies: (typeof copy)[];
  identity: { tmdbId?: number; imdbId?: string };
};

function navigation(
  plan: Plan,
  opts: { inRoom?: boolean; serverSrc?: any; serverError?: boolean } = {},
) {
  const opened: unknown[][] = [];
  const played: any[] = [];
  const plans: any[] = [];
  const created: any[] = [];
  const modals: any[] = [];
  const serverSrc = opts.serverSrc ?? {
    url: "server-next",
    meta,
    episode: nextEpisode,
    homeServer: { connectionId: "jellyfin", itemId: "ep2", versionId: "v1", quality: "original" },
  };
  const hook = hookHarness(
    "src/views/player/hooks/use-episode-navigation.ts",
    "useEpisodeNavigation",
    {
      "@/lib/cinemeta": { isAddonNativeMeta: () => false },
      "@/lib/series-episodes": {
        fetchAdjacentEpisodes: async () => ({ prev: null, next: nextEpisode }),
      },
      "@/lib/hidden-episodes": {},
      "@/lib/local-library": {
        localShowEpisodes: () => [],
        findLocalEpisode: () => null,
      },
      "@/lib/player/local-url": { isLocalUrl: () => false },
      "@/views/library/local-tab/show-group": {
        localPlayerSrc: (entry: { path: string }) => ({
          meta: { id: "local", type: "series", name: "Futurama" },
          url: entry.path,
          title: "Futurama",
        }),
      },
      "@/lib/download/completed-episode-source": {
        completedEpisodeSource: async () => null,
      },
      "@/lib/player/local-versions-modal": {
        openLocalVersions: (payload: any) => modals.push(payload),
      },
      "@/lib/local-library/episode-playback": {
        planSeriesEpisodePlayback: async (args: any) => {
          plans.push(args);
          return plan;
        },
        createServerCopyPlayerSrc: async (sourcePlan: any, sourceCopy: any, args: any) => {
          created.push({ plan: sourcePlan, copy: sourceCopy, args });
          if (opts.serverError) throw new Error("server unavailable");
          return serverSrc;
        },
      },
    },
  );
  const src = {
    meta: { id: "tt0149460", type: "series", name: "Futurama" },
    imdbId: "tt0149460",
    episode,
    url: "http://127.0.0.1:18096/Videos/ep1/stream",
    title: "Futurama",
    homeServer: {
      connectionId: "jellyfin",
      itemId: "ep1",
      versionId: "v1",
      quality: "original" as const,
    },
  };
  const settings = {
    playbackSourcePreference: "home-server",
    preferredMediaServerId: "jellyfin",
    tmdbKey: "",
    episodeHiding: false,
  } as any;
  const params = {
    src,
    settings,
    debrids: [],
    authKey: null,
    inRoom: opts.inRoom === true,
    isHost: true,
    sendInvite: () => {},
    claimHost: () => {},
    replacePlayerSrc: (next: any) => played.push(next),
    openPicker: (...args: unknown[]) => opened.push(args),
  };
  return {
    async go() {
      hook.render(params);
      await flushPromises();
      const current = hook.render(params);
      current.goToEpisode(current.adjacent.next);
      await flushPromises();
      return current;
    },
    hook,
    opened,
    played,
    plans,
    created,
    modals,
    settings,
    serverSrc,
  };
}

test("auto-next starts the next episode from the same home server instead of opening the picker", async () => {
  const h = navigation({
    decision: { kind: "home-server", copy },
    local: [],
    connections: [connection],
    serverItems: [item],
    serverCopies: [copy],
    identity: { imdbId: "tt0149460" },
  });
  await h.go();
  assert.equal(h.plans.length, 1);
  assert.equal(h.plans[0].meta.id, "tt0149460");
  assert.equal(h.plans[0].episode.season, 1);
  assert.equal(h.plans[0].episode.episode, 2);
  assert.equal(h.plans[0].imdbId, "tt0149460");
  assert.equal(h.plans[0].currentServerId, "jellyfin");
  assert.equal(h.plans[0].settings, h.settings);
  assert.deepEqual(h.created[0].copy, copy);
  assert.deepEqual(h.created[0].args, {
    meta: h.plans[0].meta,
    episode: h.plans[0].episode,
  });
  assert.equal(h.played.length, 1);
  assert.equal(h.played[0], h.serverSrc);
  assert.equal(h.opened.length, 0);
  assert.equal(h.modals.length, 0);
  h.hook.unmount();
});

test("auto-next falls back to the picker when the server copy cannot be opened", async () => {
  const h = navigation(
    {
      decision: { kind: "home-server", copy },
      local: [],
      connections: [connection],
      serverItems: [item],
      serverCopies: [copy],
      identity: { imdbId: "tt0149460" },
    },
    { serverError: true },
  );
  await h.go();
  assert.equal(h.played.length, 0);
  assert.equal(h.opened.length, 1);
  assert.deepEqual(h.opened[0], [
    { id: "tt0149460", type: "series", name: "Futurama" },
    nextEpisode,
    { autoPlay: true },
  ]);
  h.hook.unmount();
});

test("auto-next with no local or server copy keeps the addon picker fallback", async () => {
  const h = navigation({
    decision: { kind: "online" },
    local: [],
    connections: [connection],
    serverItems: [],
    serverCopies: [],
    identity: {},
  });
  await h.go();
  assert.equal(h.plans.length, 1);
  assert.equal(h.played.length, 0);
  assert.equal(h.opened.length, 1);
  assert.deepEqual(h.opened[0], [
    { id: "tt0149460", type: "series", name: "Futurama" },
    nextEpisode,
    { autoPlay: true },
  ]);
  h.hook.unmount();
});

test("auto-next chooser offers local and home-server copies and keeps the stream option", async () => {
  const local = { path: "D:\\Futurama.S01E02.mkv" };
  const h = navigation({
    decision: { kind: "chooser", reason: "ask" },
    local: [local],
    connections: [connection],
    serverItems: [item],
    serverCopies: [copy],
    identity: { imdbId: "tt0149460" },
  });
  await h.go();
  assert.equal(h.modals.length, 1);
  assert.equal(h.opened.length, 0);
  const payload = h.modals[0];
  assert.deepEqual(payload.entries, [local]);
  assert.deepEqual(payload.serverCopies, [copy]);
  await payload.onPlayServer(copy);
  assert.equal(h.played.at(-1), h.serverSrc);
  payload.onPlayLocal(local);
  assert.equal(h.played.at(-1).url, local.path);
  payload.onStream();
  assert.equal(h.opened.length, 1);
  h.hook.unmount();
});

test("watch-together navigation does not resolve private home-server copies", async () => {
  const h = navigation(
    {
      decision: { kind: "home-server", copy },
      local: [],
      connections: [connection],
      serverItems: [item],
      serverCopies: [copy],
      identity: {},
    },
    { inRoom: true },
  );
  await h.go();
  assert.equal(h.plans.length, 0);
  assert.equal(h.opened.length, 1);
  assert.equal(h.played.length, 0);
  h.hook.unmount();
});
