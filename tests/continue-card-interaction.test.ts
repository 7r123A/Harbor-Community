import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { JSDOM } from "jsdom";
import { NoSizes, titleLogoParts } from "./helpers/title-logo.ts";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import * as icons from "lucide-react";
import { createRoot } from "react-dom/client";
import {
  decideHomeServerContinuity,
  decidePlaybackSource,
  homeServerContinuityPreferenceAllows,
} from "../src/lib/media-server/playback-policy.ts";

Object.assign(globalThis, { ResizeObserver: NoSizes });

function harness(
  actual: unknown = null,
  opts: {
    settings?: Record<string, unknown>;
    item?: Record<string, unknown>;
    seasonEpisodes?: unknown[];
    animeMeta?: Promise<unknown>;
    localCw?: Record<string, unknown>;
    noHover?: boolean;
    playback?: Record<string, unknown>;
    media?: {
      connections?: unknown[];
      items?: unknown[];
      copies?: unknown[];
      createSrc?: (args: any) => Promise<any>;
      prepare?: (src: any, positionMs: number) => Promise<any>;
      latestActual?: unknown;
      continuity?: (copies: any[], connectionId: unknown) => unknown;
      allows?: (preference: unknown) => boolean;
      decide?: (...args: any[]) => unknown;
      matchesError?: boolean;
    };
    resumeEntry?: unknown;
  } = {},
) {
  const dom = new JSDOM("<!doctype html><body><div id='app'></div>", { url: "http://localhost/" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  if (opts.noHover)
    dom.window.matchMedia = ((query: string) => ({
      matches: query === "(hover: none)",
    })) as typeof dom.window.matchMedia;
  const empty = () => {};
  let animeDetected = false;
  let detectionVersion = 0;
  let animeIds = 0;
  let animeCwId: string | null = null;
  let proof: string | null = null;
  let resolveVideo: (item: any, episode: any) => Promise<any> = async () => null;
  const videoCalls: any[] = [];
  const titleCalls: any[] = [];
  let titleValue: string | null | ((checkpoint: any) => string | null | Promise<string | null>) =
    null;
  let authKeyValue = "fixture-auth";
  let observerCallback: ((entries: any[]) => void) | null = null;
  Object.assign(globalThis, {
    IntersectionObserver: class {
      constructor(callback: (entries: any[]) => void) {
        observerCallback = callback;
      }
      observe() {}
      disconnect() {}
    },
  });
  const media = opts.media ?? {};
  let target: any;
  const starts: any[] = [];
  const toasts: string[] = [];
  const removed: any[] = [];
  const serverPrepares: unknown[][] = [];
  const localVersions: unknown[][] = [];
  const playbackQueries: unknown[][] = [];
  const findArgs: any[] = [];
  const noopProvider = {
    pickEpisodeTitle: () => null,
    episodeTitleMap: () => null,
    aniZipByAnidb: async () => null,
    aniZipByAnilist: async () => null,
    aniZipByKitsu: async () => null,
    aniZipByMal: async () => null,
  };
  const t = (key: string) => key;
  let profile = "fixture-a";
  const deps: Record<string, any> = {
    ...titleLogoParts(),
    react: React,
    "react/jsx-runtime": jsx,
    "lucide-react": icons,
    "@/components/icons/play-filled": { Play: icons.Play },
    "@/lib/cinemeta": { narrowMediaType: (type: string) => type },
    "@/lib/meta-resource": { resolveMeta: async () => null },
    "@/lib/streams/playback-redirect": {
      isPlaybackRedirectCandidate: () => false,
      resolvePlaybackRedirect: async ({ url }: { url: string }) => url,
    },
    "@/lib/player/continue-playback": {
      continuationFor: (
        target: { id: string; positionMs?: number },
        _actor?: unknown,
        restart = false,
      ) => ({
        id: target.id,
        ...(target.positionMs !== undefined ? { positionMs: restart ? 0 : target.positionMs } : {}),
      }),
      canReuseRecentRemotePlayback: () => false,
      ...opts.playback,
    },
    "@/lib/resume": { readResumeEntry: () => opts.resumeEntry ?? null },
    "@/lib/providers/anime-kitsu-addon": {
      animeKitsuMeta: async () => opts.animeMeta ?? null,
    },
    "@/lib/providers/anime-franchise-root": { isSplitFranchiseKitsu: () => false },
    "@/lib/providers/kitsu": {
      parseKitsuId: (id: string) => {
        const match = /^kitsu:(\d+)/.exec(id ?? "");
        return match ? Number(match[1]) : null;
      },
    },
    "@/lib/streams/anime-identity-core": {
      aniZipEntryEpisode: () => undefined,
      isForeignSplitSeason: () => false,
      splitFranchiseDisplaySeason: () => undefined,
    },
    "@/lib/subtitles/anime-numbering": { classifyAnimeNumbering: () => ({ mode: "season" }) },
    "@/lib/providers/tmdb/tmdb-lite": { tmdbLiteMeta: async () => null },
    "@/lib/providers/tmdb": { tmdbIdFromImdb: async () => null },
    "@/lib/context-menu": {
      useContextMenu: () => ({
        open: (event: Event, value: any) => {
          event.preventDefault();
          event.stopPropagation();
          target = value;
        },
      }),
    },
    "@/lib/i18n": { useT: () => t },
    "@/lib/snapshots": { readSnapshot: () => null, useSnapshotVersion: empty },
    "@/lib/stremio": {
      episodeFromVideoId: () => null,
      isAnimeCwItem: () => false,
      libraryMetaType: (type: string) => type,
    },
    "@/lib/new-episodes": { useHasNewEpisode: () => 0 },
    "@/views/detail/tooltip": { Tooltip: ({ children }: any) => children },
    "@/lib/profiles": {
      useProfiles: () => ({ profiles: [], activeProfile: { id: profile } }),
      sharesStremioStorage: () => false,
    },
    "@/lib/auth": { useAuth: () => ({ authKey: authKeyValue }) },
    "@/lib/settings": {
      useSettings: () => ({ settings: { liquidGlass: false, ...opts.settings } }),
    },
    "@/lib/platform": { isTvBuild: () => false },
    "./catalog-artwork": {
      CatalogArtworkImage: "img",
      catalogLookahead: (_el: unknown, rootMargin: string) => ({ rootMargin }),
    },
    "@/lib/view": {
      useViewActions: () => ({
        openMeta: (meta: any) => starts.push({ details: meta }),
        openPicker: (meta: any, episode: any, mode: any) => starts.push({ meta, episode, mode }),
        openPlayer: (src: any) => starts.push({ src }),
      }),
    },
    "@/lib/watched-by": { getWatchedBy: () => null },
    "@/lib/local-library/playback": { resolveLocalPlayVersions: () => [] },
    "@/lib/local-library/player-src": { localPlayerSrc: empty },
    "@/lib/player/local-versions-modal": {
      openLocalVersions: (...args: unknown[]) => {
        localVersions.push(args);
      },
    },
    "@/lib/media-server/connections": { mediaServerConnections: () => media.connections ?? [] },
    "@/lib/media-server/index-store": { mediaServerItems: async () => media.items ?? [] },
    "@/lib/media-server/selectors": {
      matchingServerItems: () => media.items ?? [],
      serverPlayableCopies: () => media.copies ?? [],
      mediaServerIdentityFor: (metaId: string, imdbId?: string | null) => {
        const tmdb = metaId.match(/^tmdb:(?:movie|tv|series):(\d+)$/);
        return {
          tmdbId: tmdb ? Number(tmdb[1]) : undefined,
          imdbId: imdbId ?? (metaId.startsWith("tt") ? metaId : undefined),
        };
      },
    },
    "@/lib/media-server/playback": {
      createMediaServerPlayerSrc: media.createSrc ?? empty,
      decidePlaybackSource: media.decide ?? (() => ({ kind: "online" })),
    },
    "@/lib/media-server/playback-target": {
      findHomeServerMatches: async (args: unknown) => {
        findArgs.push(args);
        if (media.matchesError) throw new Error("The home server took too long to answer.");
        return {
          connections: media.connections ?? [],
          items: media.items ?? [],
          copies: media.copies ?? [],
        };
      },
      prepareHomeServerSrc: async (src: any, positionMs: number) => {
        serverPrepares.push([src, positionMs]);
        return media.prepare ? media.prepare(src, positionMs) : src;
      },
      createHomeServerSrcForCopy: async (args: any) => {
        const connection = args.matches.connections.find(
          (entry: any) => entry.id === args.copy.connectionId,
        );
        const item = args.matches.items.find(
          (entry: any) =>
            entry.connectionId === args.copy.connectionId && entry.id === args.copy.itemId,
        );
        if (!connection || !item || !media.createSrc) return null;
        return media.createSrc({
          meta: args.meta,
          imdbId: args.imdbId,
          episode: args.episode,
          connection,
          item,
          versionId: args.copy.version.id,
          quality: args.quality,
          startPositionMs: args.startPositionMs,
        });
      },
    },
    "@/lib/media-server/playback-policy": {
      decideHomeServerContinuity: media.continuity ?? (() => ({ kind: "none" })),
      homeServerContinuityPreferenceAllows: media.allows ?? (() => false),
    },
    "@/lib/series-episodes": { fetchSeasonEpisodes: async () => opts.seasonEpisodes ?? [] },
    "@/lib/providers/anizip": noopProvider,
    "@/lib/providers/anime-episode-build": { isGenericEpisodeName: (n: unknown) => !n },
    "@/lib/providers/anime-mapping": { animeMappingByKitsu: async () => null },
    "@/lib/logo": { peekCachedLogo: () => null, resolveLogo: async () => null },
    "@/lib/anime-title": {
      resolvePreferredAnimeTitle: async (id: string, lang: string, checkpoint: any) => {
        titleCalls.push({ id, lang, videoId: checkpoint?.videoId });
        return typeof titleValue === "function" ? titleValue(checkpoint) : titleValue;
      },
    },
    "@/lib/providers/jikan": { stripFranchiseSuffix: (name: string) => name },
    "@/lib/anime-cw-ids": {
      getAnimeCwId: () => animeCwId,
      animeCwIdsVersion: () => animeIds,
      subscribeAnimeCwIds: () => () => {},
      notifyAnimeCwIds: empty,
    },
    "@/lib/cw-card-coords": { rememberCardCoords: () => false },
    "@/lib/anime-detect": {
      isDetectedAnime: () => animeDetected,
      useDetectedAnimeVersion: () => detectionVersion,
    },
    "@/lib/cw-anime-identity": { provenCwAnimeIdentity: () => proof },
    "@/lib/streams/anime-identity": {
      resolveAnimeIdentity: async () =>
        assert.fail("ordinary series must not resolve anime identity"),
    },
    "@/lib/anime-tracker-entry": {
      resolveTrackerAnimeEntry: async () =>
        assert.fail("ordinary series must not resolve anime tracker identity"),
    },
    "@/lib/cw-anime-episode": {
      aniZipLookupKey: () => null,
      applyAniZipEpisode: empty,
      needsAniZipSyncIds: () => false,
      providerMappedEpisode: () => null,
    },
    "@/lib/cw-anime-video": {
      resolveCwAnimeVideo: async (entry: any, episode: any) => {
        videoCalls.push({ item: entry, episode });
        return resolveVideo(entry, episode);
      },
    },
    "@/components/ThreeLiquidGlassSurface": {
      ThreeLiquidGlassSurface: ({ children }: any) => children,
    },
    "@/components/lists/list-toast": {
      emitListToast: (message: string) => {
        toasts.push(message);
      },
    },
    "@/lib/playback-history": {
      capturePlaybackActor: () => profile,
      isPlaybackActorCurrent: (actor: string) => profile === actor,
      readActualPlaybackForTarget: (...args: unknown[]) => {
        playbackQueries.push(args);
        return actual;
      },
      latestActualPlaybackForMeta: () => media.latestActual ?? null,
    },
    "@/lib/cw-dismiss": {
      isCwDismissed: (item: any) => removed.some((entry) => entry._id === item._id),
    },
    "@/lib/local-cw": opts.localCw ?? {
      localCwEntry: () => ({}),
      localCwEntryMerged: () => ({}),
    },
    "@/lib/manual-watched": { isManualWatchedDismissed: () => false },
    "@/lib/active-profile-id": { isNuvioProviderActive: () => false },
  };
  const load = (path: string) => {
    const mod = { exports: {} as any };
    const output = ts.transpileModule(
      readFileSync(new URL(`../${path}`, import.meta.url), "utf8"),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          jsx: ts.JsxEmit.ReactJSX,
          target: ts.ScriptTarget.ES2022,
        },
      },
    ).outputText;
    new Function("require", "module", "exports", output)(
      (name: string) => {
        if (name === "@/lib/continue-card-actions") return load("src/lib/continue-card-actions.ts");
        if (name === "@/lib/cw-anime-play") return load("src/lib/cw-anime-play.ts");
        if (name === "@/lib/touch-tap") return load("src/lib/touch-tap.ts");
        if (name.startsWith("@/assets/")) return "fixture-art";
        assert.ok(name in deps, `Unexpected dependency ${name}`);
        return deps[name];
      },
      mod,
      mod.exports,
    );
    return mod.exports;
  };
  const { ContinueCard } = load("src/components/continue-card.tsx");
  const root = createRoot(document.querySelector("#app")!);
  let item = opts.item ?? {
    _id: "older-b",
    type: "series",
    name: "Older B",
    state: { season: 2, episode: 3, video_id: "older-b:2:3", duration: 600000, timeOffset: 90000 },
  };
  const render = async () =>
    React.act(() =>
      root.render(
        jsx.jsx(ContinueCard, {
          item,
          onDismiss: (entry: any) => {
            removed.push(entry);
          },
        }),
      ),
    );
  return {
    starts,
    toasts,
    removed,
    playbackQueries,
    serverPrepares,
    localVersions,
    findArgs,
    videoCalls,
    titleCalls,
    item,
    render,
    setItem(next: any) {
      item = next;
    },
    setAuthKey(value: string) {
      authKeyValue = value;
    },
    setTitleValue(
      value: string | null | ((checkpoint: any) => string | null | Promise<string | null>),
    ) {
      titleValue = value;
    },
    setAnimeDetected(value: boolean) {
      animeDetected = value;
    },
    bumpDetection() {
      detectionVersion += 1;
    },
    bumpAnimeIds() {
      animeIds += 1;
    },
    setAnimeCwId(value: string | null) {
      animeCwId = value;
    },
    setProof(value: string | null) {
      proof = value;
    },
    setResolveVideo(fn: (item: any, episode: any) => Promise<any>) {
      resolveVideo = fn;
    },
    async intersect() {
      await React.act(async () => {
        observerCallback?.([{ isIntersecting: true }]);
        await Promise.resolve();
      });
    },
    async flush() {
      await React.act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
    },
    get target() {
      return target;
    },
    set profile(value: string) {
      profile = value;
    },
    async context(selector: string) {
      await React.act(() =>
        document
          .querySelector(selector)!
          .dispatchEvent(
            new dom.window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
          ),
      );
    },
    async click(selector: string, pointerType = "mouse") {
      await React.act(async () => {
        const event = new dom.window.MouseEvent("click", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "pointerType", { value: pointerType });
        document.querySelector(selector)!.dispatchEvent(event);
        await Promise.resolve();
      });
    },
    async dispose() {
      await React.act(() => root.unmount());
      dom.window.close();
    },
  };
}

test("real ContinueCard keeps original playback while its menu groups sources and removal for the clicked entry", async () => {
  const h = harness();
  try {
    await h.render();
    await h.click("button[title='Choose another source']");
    assert.deepEqual(h.starts[0].mode, { autoPlay: false, resume: false });
    for (const selector of [
      "button[title='Choose another source']",
      "button[aria-label='Open details: Older B']",
      "button[title='Play']",
    ]) {
      await h.context(selector);
      assert.equal(h.target.meta.id, "older-b");
      assert.deepEqual(
        h.target.primary.actions().map((action: any) => action.label),
        ["Choose another source", "Remove from Continue Watching"],
      );
      assert.equal(h.target.extra, undefined, "removal is not duplicated below the title actions");
      await React.act(() => h.target.primary.actions()[0].run());
      const request = h.starts.at(-1);
      assert.equal(request.meta.id, "older-b");
      assert.deepEqual(request.episode, { season: 2, episode: 3 });
      assert.deepEqual(request.mode, { autoPlay: false, resume: false });
    }
    await h.click("button[title='Play']");
    assert.deepEqual(h.starts.at(-1).mode, { autoPlay: true, resume: true });
    await React.act(() => h.target.primary.actions()[1].run());
    assert.equal(h.removed[0], h.item);
    assert.equal(h.target.isValid(), false);
  } finally {
    await h.dispose();
  }
});

test("tapping the picture plays when Instant play is on, since a phone never shows the play button", async () => {
  const phone = harness(null, { noHover: true, settings: { instantPlay: true } });
  try {
    await phone.render();
    const card = document.querySelector("[data-continue-card-trigger]")!;
    assert.equal(card.getAttribute("title"), "Play");
    await phone.click("[data-continue-card-trigger]", "touch");
    assert.deepEqual(phone.starts.at(-1).mode, { autoPlay: true, resume: true });
    await phone.context("[data-continue-card-trigger]");
    assert.equal(phone.target.primary.actions()[0].label, "Choose another source");
  } finally {
    await phone.dispose();
  }

  const laptop = harness(null, { settings: { instantPlay: true } });
  try {
    await laptop.render();
    await laptop.click("[data-continue-card-trigger]");
    assert.deepEqual(laptop.starts.at(-1).mode, { autoPlay: false, resume: false });
    await laptop.click("[data-continue-card-trigger]", "touch");
    assert.deepEqual(laptop.starts.at(-1).mode, { autoPlay: true, resume: true });
  } finally {
    await laptop.dispose();
  }

  const manual = harness(null, { noHover: true, settings: { instantPlay: false } });
  try {
    await manual.render();
    await manual.click("[data-continue-card-trigger]", "touch");
    assert.deepEqual(manual.starts.at(-1).mode, { autoPlay: false, resume: false });
  } finally {
    await manual.dispose();
  }
});

test("Play refreshes the saved release and Choose another source opens an independent picker", async () => {
  const h = harness({ id: "saved-aio", src: { streamRef: { infoHash: "saved-hash" } } });
  try {
    await h.render();
    await h.click("button[title='Play']");
    assert.deepEqual(h.starts.at(-1).mode, {
      autoPlay: true,
      resume: true,
      continuation: { id: "saved-aio" },
    });
    await h.click("button[title='Choose another source']");
    assert.deepEqual(h.starts.at(-1).mode, { autoPlay: false, resume: false });
  } finally {
    await h.dispose();
  }
});

test("an episode dated in the future can play when the user allows unreleased episodes", async () => {
  const future = new Date(Date.now() + 2 * 86400000).toISOString();
  const item = {
    _id: "future-card",
    type: "series",
    name: "Future Card",
    upNext: true,
    state: {
      season: 1,
      episode: 2,
      video_id: "future-card:1:2",
      duration: 600000,
      timeOffset: 0,
    },
  };
  const seasonEpisodes = [{ episode: 2, name: "Episode 2", airDate: future }];
  const flush = () =>
    React.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  const playButtons = () => [
    ...document.querySelectorAll<HTMLButtonElement>("button[title='Play']"),
  ];

  const blocked = harness(null, { item, seasonEpisodes, settings: { cwPlayUnreleased: false } });
  try {
    await blocked.render();
    await flush();
    const buttons = playButtons();
    assert.ok(buttons.length > 0);
    assert.ok(buttons.every((button) => button.disabled));
  } finally {
    await blocked.dispose();
  }

  const allowed = harness(null, { item, seasonEpisodes, settings: { cwPlayUnreleased: true } });
  try {
    await allowed.render();
    await flush();
    const buttons = playButtons();
    assert.ok(buttons.length > 0);
    assert.ok(buttons.every((button) => !button.disabled));
    await allowed.click("button[title='Play']");
    const started = allowed.starts.at(-1);
    assert.equal(started.episode.season, 1);
    assert.equal(started.episode.episode, 2);
  } finally {
    await allowed.dispose();
  }
});

test("an open older-card menu cannot execute after a profile change", async () => {
  const h = harness();
  try {
    await h.render();
    await h.context("button[title='Play']");
    const target = h.target;
    h.profile = "fixture-b";
    await h.render();
    assert.equal(target.isValid(), false);
    await assert.rejects(target.primary.actions()[0].run(), /no longer available/);
    await assert.rejects(target.primary.actions()[1].run(), /no longer available/);
    assert.equal(h.starts.length, 0);
    assert.equal(h.removed.length, 0);
  } finally {
    await h.dispose();
  }
});

test("original removal invalidates an already-open card menu and matches removal from a separate equivalent fixture", async () => {
  const original = harness();
  let directItem: unknown;
  try {
    await original.render();
    await original.context("button[title='Play']");
    const openMenu = original.target;
    await original.click("button[aria-label='Remove from Continue Watching']");
    directItem = original.removed[0];
    assert.equal(openMenu.isValid(), false);
    await assert.rejects(openMenu.primary.actions()[0].run(), /no longer available/);
    await assert.rejects(openMenu.primary.actions()[1].run(), /no longer available/);
    assert.equal(original.removed.length, 1);
    assert.equal(original.starts.length, 0);
  } finally {
    await original.dispose();
  }
  const contextual = harness();
  try {
    await contextual.render();
    await contextual.context("button[title='Play']");
    await React.act(() => contextual.target.primary.actions()[1].run());
    assert.deepEqual(contextual.removed, [directItem]);
  } finally {
    await contextual.dispose();
  }
});

const catalogItem = (episode = 11) => ({
  _id: "tt0434665",
  type: "series",
  name: "Bleach",
  state: {
    season: 4,
    episode,
    video_id: `tt0434665:4:${episode}`,
    duration: 1_440_000,
    timeOffset: 60_000,
  },
});

const courVideo = (entry: string, episode = 11) => ({
  id: `kitsu:${entry}:${episode}`,
  title: "The Blade and Me",
  season: 1,
  episode,
  imdbSeason: 4,
  imdbEpisode: episode,
});

test("a checkpoint proof that arrives after mount resolves the cour, title and details", async () => {
  const h = harness(null, { item: catalogItem() });
  h.setTitleValue((checkpoint) =>
    checkpoint?.videoId === "kitsu:49444:11" ? "Bleach: Thousand-Year Blood War" : "Bleach",
  );
  h.setResolveVideo(async () => courVideo("49444"));
  try {
    await h.render();
    await h.intersect();
    await h.flush();
    assert.equal(h.videoCalls.length, 0, "no verified source identity yet");

    h.setProof("kitsu:49444");
    h.bumpAnimeIds();
    await h.render();
    await h.flush();

    assert.equal(h.videoCalls.length, 1);
    assert.match(document.body.textContent ?? "", /Thousand-Year Blood War/);
    await h.click("button[aria-label^='Open details']");
    const details = h.starts.filter((entry) => entry.details).at(-1);
    assert.equal(details?.details?.id, "kitsu:49444");
  } finally {
    await h.dispose();
  }
});

test("a late cour result cannot replace a newer cour", async () => {
  const h = harness(null, { item: catalogItem() });
  h.setProof("kitsu:111");
  h.setTitleValue((checkpoint) =>
    checkpoint?.videoId === "kitsu:222:11"
      ? "Cour B"
      : checkpoint?.videoId === "kitsu:111:11"
        ? "Cour A"
        : "Bleach",
  );
  const pending: Array<(value: unknown) => void> = [];
  h.setResolveVideo(() => new Promise((resolve) => pending.push(resolve)));
  try {
    await h.render();
    await h.intersect();
    await h.flush();
    assert.equal(h.videoCalls.length, 1);

    h.setProof("kitsu:222");
    h.bumpAnimeIds();
    await h.render();
    await h.flush();
    assert.equal(h.videoCalls.length, 2);

    await React.act(async () => {
      pending[1](courVideo("222"));
      await Promise.resolve();
    });
    await h.flush();
    assert.match(document.body.textContent ?? "", /Cour B/);

    await React.act(async () => {
      pending[0](courVideo("111"));
      await Promise.resolve();
    });
    await h.flush();
    assert.match(document.body.textContent ?? "", /Cour B/);
    assert.doesNotMatch(document.body.textContent ?? "", /Cour A/);
  } finally {
    await h.dispose();
  }
});

test("a changed identity hides the old cour title before the new one resolves", async () => {
  const h = harness(null, { item: catalogItem() });
  h.setProof("kitsu:111");
  h.setTitleValue((checkpoint) => (checkpoint?.videoId === "kitsu:111:11" ? "Cour A" : "Bleach"));
  h.setResolveVideo(async () => courVideo("111"));
  try {
    await h.render();
    await h.intersect();
    await h.flush();
    assert.match(document.body.textContent ?? "", /Cour A/);

    h.setProof("kitsu:222");
    h.setResolveVideo(() => new Promise(() => {}));
    h.bumpAnimeIds();
    await h.render();
    await h.flush();

    assert.doesNotMatch(document.body.textContent ?? "", /Cour A/);
    assert.match(document.body.textContent ?? "", /Bleach/);
  } finally {
    await h.dispose();
  }
});

test("a checkpoint change waits for its own intersection", async () => {
  const h = harness(null, { item: catalogItem(5) });
  h.setProof("kitsu:49444");
  h.setResolveVideo(async () => courVideo("49444", 5));
  try {
    await h.render();
    await h.intersect();
    await h.flush();
    assert.equal(h.videoCalls.length, 1);

    h.setItem(catalogItem(6));
    await h.render();
    await h.flush();
    assert.equal(h.videoCalls.length, 1, "the old observation must not authorize E6");

    await h.intersect();
    await h.flush();
    assert.equal(h.videoCalls.length, 2);
  } finally {
    await h.dispose();
  }
});

test("unrelated version bumps keep a resolved cour while auth changes resolve again", async () => {
  const h = harness(null, { item: catalogItem() });
  h.setProof("kitsu:49444");
  h.setResolveVideo(async () => courVideo("49444"));
  try {
    await h.render();
    await h.intersect();
    await h.flush();
    assert.equal(h.videoCalls.length, 1);

    h.bumpDetection();
    h.bumpAnimeIds();
    await h.render();
    await h.flush();
    assert.equal(h.videoCalls.length, 1, "a completed lookup is not repeated");

    h.setAuthKey("other-auth");
    await h.render();
    await h.flush();
    assert.equal(h.videoCalls.length, 1, "the reset waits for visibility");
    await h.intersect();
    await h.flush();
    assert.equal(h.videoCalls.length, 2, "a new auth identity resolves again");
  } finally {
    await h.dispose();
  }
});

test("a failed lookup is retried after a relevant bump", async () => {
  const h = harness(null, { item: catalogItem() });
  h.setProof("kitsu:49444");
  h.setResolveVideo(async () => null);
  try {
    await h.render();
    await h.intersect();
    await h.flush();
    assert.equal(h.videoCalls.length, 1);

    h.setResolveVideo(async () => courVideo("49444"));
    h.bumpAnimeIds();
    await h.render();
    await h.flush();
    assert.equal(h.videoCalls.length, 2);
  } finally {
    await h.dispose();
  }
});

test("detection and a mapping arriving after mount resolve the cour", async () => {
  const h = harness(null, { item: catalogItem() });
  h.setResolveVideo(async () => courVideo("49444"));
  try {
    await h.render();
    await h.intersect();
    await h.flush();
    assert.equal(h.videoCalls.length, 0, "no mapping, proof or detection yet");

    h.setAnimeDetected(true);
    h.setAnimeCwId("kitsu:49444");
    h.bumpDetection();
    await h.render();
    await h.flush();

    assert.equal(h.videoCalls.length, 1);
  } finally {
    await h.dispose();
  }
});

test("a recorded Kitsu stream alone makes a catalog card eligible", async () => {
  const base = catalogItem();
  const item = { ...base, state: { ...base.state, video_id: "kitsu:49444:11" } };
  const h = harness(null, { item });
  h.setResolveVideo(async () => courVideo("49444"));
  try {
    await h.render();
    await h.intersect();
    await h.flush();
    assert.equal(h.videoCalls.length, 1, "the saved stream is a verified source");
  } finally {
    await h.dispose();
  }
});

test("a mapping change hides a title that resolved without a cour video", async () => {
  const h = harness(null, { item: catalogItem() });
  h.setProof("kitsu:111");
  h.setResolveVideo(async () => null);
  h.setTitleValue("Title A");
  try {
    await h.render();
    await h.intersect();
    await h.flush();
    assert.match(document.body.textContent ?? "", /Title A/);

    h.setTitleValue(() => new Promise(() => {}));
    h.setProof("kitsu:222");
    h.bumpAnimeIds();
    await h.render();
    await h.flush();

    assert.doesNotMatch(document.body.textContent ?? "", /Title A/);
  } finally {
    await h.dispose();
  }
});

test("a late E5 cour cannot replace E6", async () => {
  const h = harness(null, { item: catalogItem(5) });
  h.setProof("kitsu:49444");
  const pending: Array<(value: unknown) => void> = [];
  h.setResolveVideo(() => new Promise((resolve) => pending.push(resolve)));
  try {
    await h.render();
    await h.intersect();
    await h.flush();
    assert.equal(h.videoCalls.length, 1);

    h.setItem(catalogItem(6));
    await h.render();
    await h.flush();
    assert.equal(h.videoCalls.length, 1, "E6 waits for its own observation");
    await h.intersect();
    await h.flush();
    assert.equal(h.videoCalls.length, 2);

    await React.act(async () => {
      pending[1](courVideo("49444", 6));
      await Promise.resolve();
    });
    await h.flush();
    assert.equal(h.titleCalls.at(-1)?.videoId, "kitsu:49444:6");

    await React.act(async () => {
      pending[0](courVideo("49444", 5));
      await Promise.resolve();
    });
    await h.flush();
    assert.equal(h.titleCalls.at(-1)?.videoId, "kitsu:49444:6", "E5 is ignored");
  } finally {
    await h.dispose();
  }
});

test("a hydration reset without a key change re-resolves the cour", async () => {
  const h = harness(null, { item: catalogItem() });
  h.setProof("kitsu:49444");
  h.setResolveVideo(async () => courVideo("49444"));
  try {
    await h.render();
    await h.intersect();
    await h.flush();
    assert.equal(h.videoCalls.length, 1);

    h.setItem({ ...h.item, type: "anime" });
    await h.render();
    await h.intersect();
    await h.flush();

    assert.equal(h.videoCalls.length, 2, "the cleared cour resolves again");
  } finally {
    await h.dispose();
  }
});

test("a repaired anime card plays the verified native stream while resuming its original source", async () => {
  const source = {
    _id: "mal:14719",
    type: "series",
    name: "JoJo's Bizarre Adventure (2012)",
    state: {
      season: 6,
      episode: 1,
      video_id: "kitsu:49847:1",
      timeOffset: 240_000,
      duration: 1_440_000,
    },
  };
  const card = {
    ...source,
    _id: "kitsu:49847",
    cwRepairSourceId: source._id,
    cwMembers: [source],
  };
  const h = harness(null, { item: card });
  try {
    await h.render();
    await h.click("button[title='Play']");
    await h.flush();
    const play = h.starts.at(-1);
    assert.equal(play.meta.id, "mal:14719", "resume/sync uses the actual library source");
    assert.equal(play.episode.sourceMetaId, "kitsu:49847", "tracker targets native entry");
    assert.equal(play.episode.kitsuStreamId, "kitsu:49847:1");
    assert.deepEqual(play.mode, { autoPlay: true, resume: true });
    assert.equal(h.playbackQueries.at(-1)?.[0], "mal:14719");

    await h.click("button[title='Choose another source']");
    await h.flush();
    const choose = h.starts.at(-1);
    assert.equal(choose.meta.id, "mal:14719");
    assert.equal(choose.episode.sourceMetaId, "kitsu:49847");
    assert.equal(choose.episode.kitsuStreamId, "kitsu:49847:1");

    await h.click("button[aria-label^='Open details:']");
    assert.equal(h.starts.at(-1)?.details?.id, "kitsu:49847", "details use native owner");

    await h.click("button[aria-label='Remove from Continue Watching']");
    assert.equal(h.removed.length, 1);
    assert.equal(h.removed[0].cwRepairSourceId, "mal:14719");
    assert.deepEqual(h.removed[0].cwMembers, [source]);
  } finally {
    await h.dispose();
  }
});

test("an offline repaired IMDb catalog card uses the verified native stream but keeps catalog resume", async () => {
  const source = {
    _id: "tt2359704",
    type: "series",
    name: "JoJo's Bizarre Adventure",
    isAnime: true,
    state: {
      season: 6,
      episode: 1,
      video_id: "tt2359704:6:1",
      timeOffset: 360_000,
      duration: 1_440_000,
    },
  };
  const card = {
    ...source,
    _id: "kitsu:49847",
    cwRepairSourceId: source._id,
    cwRepairNativeStreamId: "kitsu:49847:1",
    cwMembers: [source],
  };
  const h = harness(null, { item: card });
  try {
    await h.render();
    await h.click("button[title='Play']");
    await h.flush();
    const request = h.starts.at(-1);
    assert.equal(request.meta.id, "tt2359704");
    assert.equal(request.episode.kitsuStreamId, "kitsu:49847:1");
    assert.equal(request.episode.sourceMetaId, "kitsu:49847");
    assert.deepEqual(request.mode, { autoPlay: true, resume: true });
    assert.equal(h.playbackQueries.at(-1)?.[0], "tt2359704");
  } finally {
    await h.dispose();
  }
});

test("split-cour repairs preserve original provider episode 13 for resume and native episode 1 for trackers", async () => {
  const source = {
    _id: "tt13706018",
    type: "series",
    name: "Spy x Family",
    isAnime: true,
    state: {
      season: 1,
      episode: 13,
      video_id: "tt13706018:1:13",
      timeOffset: 480_000,
      duration: 1_440_000,
    },
  };
  const card = {
    ...source,
    _id: "kitsu:45619",
    cwRepairSourceId: source._id,
    cwRepairNativeStreamId: "kitsu:45619:1",
    cwMembers: [source],
  };
  const h = harness(null, { item: card });
  try {
    await h.render();
    await h.click("button[title='Play']");
    await h.flush();
    const request = h.starts.at(-1);
    assert.equal(request.meta.id, "tt13706018");
    assert.equal(request.episode.season, 1);
    assert.equal(request.episode.episode, 13, "original provider coordinate controls resume");
    assert.equal(request.episode.kitsuStreamId, "kitsu:45619:1");
    assert.equal(request.episode.sourceMetaId, "kitsu:45619");
    assert.deepEqual(h.playbackQueries.at(-1), ["tt13706018", 1, 13]);
  } finally {
    await h.dispose();
  }
});

// The real local store module over a fake localStorage, so a card is checked against the same
// two stores (shared and the profile's private one) the pages build their rows from.
function realLocalCw(
  stores: { shared?: string[]; private?: string[] },
  scope: { privateOnly?: boolean } = {},
) {
  const data = new Map<string, string>();
  const checkpoints = (ids: string[] = []) =>
    JSON.stringify(
      Object.fromEntries(
        ids.map((id) => [
          id,
          {
            id,
            type: "series",
            name: id,
            season: 1,
            episode: 16,
            positionMs: 60000,
            durationMs: 1400000,
            t: 1,
          },
        ]),
      ),
    );
  data.set("harbor.localcw.v1.fixture-a", checkpoints(stores.shared));
  data.set("harbor.localcw.private.v1.fixture-a", checkpoints(stores.private));
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  };
  const output = ts.transpileModule(
    readFileSync(new URL("../src/lib/local-cw.ts", import.meta.url), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  const exports = {} as any;
  new Function("require", "exports", "localStorage", "window", output)(
    (name: string) => {
      if (name === "./cw-profile")
        return {
          privateCwProfileId: () => (scope.privateOnly ? "fixture-a" : null),
          cwProfileScope: () => ({
            profileId: "fixture-a",
            sharedId: "fixture-a",
            private: !!scope.privateOnly,
          }),
        };
      if (name === "./active-profile-id")
        return { isNuvioProviderActive: () => false, getNuvioActiveSlot: () => 1 };
      if (name === "./durable-store")
        return {
          durableSetItem: (key: string, value: string) => localStorage.setItem(key, value),
          syncDurableStore: () => {},
        };
      throw new Error(`Unexpected dependency ${name}`);
    },
    exports,
    storage,
    { addEventListener: () => {} },
  );
  return exports;
}

const localCard = {
  _id: "tt-local",
  type: "series",
  name: "Local Show",
  local: true,
  state: {
    season: 1,
    episode: 16,
    video_id: "tt-local:1:16",
    duration: 1400000,
    timeOffset: 60000,
  },
};

test("a local card listed from the profile's private store plays and keeps its menu", async () => {
  // Playback saves a cloud-capable title to the private store only, and the pages list that store
  // too. The card has to find the checkpoint where the page found it.
  const localCw = realLocalCw({ private: ["tt-local"] });
  assert.deepEqual(
    localCw.listLocalCwMerged(false).map((entry: any) => entry.id),
    ["tt-local"],
    "the page lists the private checkpoint",
  );
  const h = harness(null, { item: localCard, localCw });
  try {
    await h.render();
    await h.context("button[title='Play']");
    assert.equal(h.target.isValid(), true, "the right-click menu belongs to a live entry");
    await h.click("button[title='Play']");
    assert.equal(h.starts.length, 1, "Play starts playback");
    assert.equal(h.starts[0].meta.id, "tt-local");
    assert.deepEqual(h.starts[0].mode, { autoPlay: true, resume: true });
    await React.act(() => h.target.primary.actions()[0].run());
    assert.deepEqual(h.starts.at(-1).mode, { autoPlay: false, resume: false });
  } finally {
    await h.dispose();
  }
});

test("a local card whose checkpoint is in neither store stays refused", async () => {
  const h = harness(null, { item: localCard, localCw: realLocalCw({}) });
  try {
    await h.render();
    await h.context("button[title='Play']");
    assert.equal(h.target.isValid(), false);
    await h.click("button[title='Play']");
    assert.equal(h.starts.length, 0);
  } finally {
    await h.dispose();
  }
});

test("a private scope does not accept a checkpoint that only the shared store holds", async () => {
  const localCw = realLocalCw({ shared: ["tt-local"] }, { privateOnly: true });
  assert.deepEqual(localCw.listLocalCwMerged(true), [], "a private scope does not list it either");
  const h = harness(null, { item: localCard, localCw });
  try {
    await h.render();
    await h.context("button[title='Play']");
    assert.equal(h.target.isValid(), false);
    await h.click("button[title='Play']");
    assert.equal(h.starts.length, 0);
  } finally {
    await h.dispose();
  }
});

const pill = () => document.querySelector("#app")!.textContent ?? "";

test("the time left never turns into the title of the episode in front of the user", async () => {
  let answer: (episodes: unknown[]) => void = () => {};
  const waiting = new Promise<unknown[]>((resolve) => (answer = resolve));
  const h = harness(null, { seasonEpisodes: waiting as unknown as unknown[] });
  try {
    await h.render();
    assert.ok(!pill().includes("m left"), "the title is still being looked up");
    await React.act(async () => answer([{ episode: 3, name: "The Fly" }]));
    await h.flush();
    assert.ok(pill().includes("The Fly"));
    assert.ok(!pill().includes("m left"));
  } finally {
    await h.dispose();
  }
});

test("an episode without a title shows the time left once that is known", async () => {
  const h = harness(null, { seasonEpisodes: [{ episode: 3 }] });
  try {
    await h.render();
    await h.flush();
    assert.ok(pill().includes("m left"));
  } finally {
    await h.dispose();
  }
});

test("a film shows the time left at once", async () => {
  const h = harness(null, {
    item: {
      _id: "film",
      type: "movie",
      name: "Film",
      state: { duration: 600000, timeOffset: 90000 },
    },
    seasonEpisodes: new Promise(() => {}) as unknown as unknown[],
  });
  try {
    await h.render();
    assert.ok(pill().includes("m left"));
  } finally {
    await h.dispose();
  }
});

test("a card that comes back shows the title it already knows", async () => {
  const item = {
    _id: "returning",
    type: "series",
    name: "Returning",
    state: { season: 1, episode: 1, duration: 600000, timeOffset: 90000 },
  };
  const answers: { item: typeof item; seasonEpisodes: unknown } = {
    item,
    seasonEpisodes: [{ episode: 1, name: "Pilot" }],
  };
  const h = harness(null, answers as Parameters<typeof harness>[1]);
  try {
    await h.render();
    await h.flush();
    answers.seasonEpisodes = new Promise(() => {});
    h.setItem({ ...item, _id: "other" });
    await h.render();
    await h.flush();
    assert.ok(!pill().includes("Pilot"), "another card does not get this title");
    h.setItem(item);
    await h.render();
    assert.ok(pill().includes("Pilot"), "known before the lookup answers again");
  } finally {
    await h.dispose();
  }
});

test("an anime episode without a title shows the time left as soon as that is known", async () => {
  let answer: (meta: unknown) => void = () => {};
  const h = harness(null, {
    item: {
      _id: "kitsu:901",
      type: "series",
      name: "Anime",
      state: { video_id: "kitsu:901:4", duration: 600000, timeOffset: 90000 },
    },
    animeMeta: new Promise((resolve) => (answer = resolve)),
  });
  try {
    await h.render();
    await h.intersect();
    assert.ok(!pill().includes("m left"), "the title is still being looked up");
    await React.act(async () => answer({ name: "Anime", videos: [] }));
    await h.flush();
    assert.ok(pill().includes("m left"));
  } finally {
    await h.dispose();
  }
});

test("a title in another language is not taken for the one that is known", async () => {
  const opts = {
    item: {
      _id: "translated",
      type: "series",
      name: "Translated",
      state: { season: 1, episode: 1, duration: 600000, timeOffset: 90000 },
    },
    settings: { tmdbLanguage: "en" },
    seasonEpisodes: [{ episode: 1, name: "The Fly" }] as unknown,
  };
  const first = harness(null, opts as Parameters<typeof harness>[1]);
  try {
    await first.render();
    await first.flush();
    assert.ok(pill().includes("The Fly"));
    const other = { ...opts.item, _id: "elsewhere" };
    first.setItem(other);
    await first.render();
    await first.flush();
    opts.settings = { tmdbLanguage: "de" };
    opts.seasonEpisodes = new Promise(() => {});
    first.setItem(opts.item);
    await first.render();
    assert.ok(!pill().includes("The Fly"));
  } finally {
    await first.dispose();
  }
});

test("replaying the recent link starts at the place of the continuation, not at the saved one", async () => {
  const actual = {
    id: "recent",
    positionMs: 1_200_000,
    src: { url: "https://fixture.test/a.mkv" },
  };
  const h = harness(actual, {
    playback: {
      continuationFor: ({ id }: { id: string }) => ({ id, positionMs: 5_400_000 }),
      canReuseRecentRemotePlayback: () => true,
    },
  });
  try {
    await h.render();
    await h.click("button[title='Play']");
    await h.flush();
    const { src } = h.starts.at(-1);
    assert.equal(src.startPositionMs, 5_400_000);
    assert.equal(src.continuation.positionMs, 5_400_000);
  } finally {
    await h.dispose();
  }
});

test("an unfinished home-server Continue Watching entry reopens its exact server copy and position", async () => {
  const actual = {
    id: "server-session",
    completed: false,
    positionMs: 123_000,
    actor: "fixture-a",
    src: {
      meta: { id: "older-b", type: "series", name: "Older B" },
      episode: { season: 2, episode: 3 },
      url: "https://server.invalid/expired-token",
      title: "Older B",
      homeServer: {
        connectionId: "jellyfin",
        itemId: "jellyfin-ep-3",
        versionId: "jellyfin-v1",
        quality: "original",
      },
    },
  };
  const h = harness(actual, {
    settings: { playbackSourcePreference: "online" },
    media: {
      allows: homeServerContinuityPreferenceAllows,
      prepare: async (src, positionMs) => ({
        ...src,
        url: "https://server.invalid/fresh-token",
        startPositionMs: positionMs,
      }),
    },
  });
  try {
    await h.render();
    await h.click("button[title='Play']");
    await h.flush();
    assert.equal(h.serverPrepares.length, 1);
    assert.equal(h.serverPrepares[0][1], 123_000);
    const opened = h.starts.find((entry) => entry.src);
    assert.ok(opened, "the server copy opens directly instead of the addon picker");
    assert.equal(opened.src.url, "https://server.invalid/fresh-token");
    assert.equal(opened.src.homeServer.connectionId, "jellyfin");
    assert.equal(opened.src.startPositionMs, 123_000);
    assert.equal(opened.src.resume, true);
    assert.deepEqual(opened.src.continuation, {
      id: "server-session",
      positionMs: 123_000,
    });
  } finally {
    await h.dispose();
  }
});

test("a server resume ignores an older fractional resume-store entry", async () => {
  const actual = {
    id: "server-session-fraction",
    completed: false,
    positionMs: 123_000,
    actor: "fixture-a",
    src: {
      meta: { id: "older-b", type: "series", name: "Older B" },
      episode: { season: 2, episode: 3 },
      url: "https://server.invalid/expired-token",
      title: "Older B",
      homeServer: {
        connectionId: "jellyfin",
        itemId: "jellyfin-ep-3",
        versionId: "jellyfin-v1",
        quality: "original",
      },
    },
  };
  const h = harness(actual, {
    settings: { playbackSourcePreference: "online" },
    resumeEntry: { ms: 60_000.5, t: 1 },
    media: {
      allows: homeServerContinuityPreferenceAllows,
      prepare: async (src, positionMs) => ({
        ...src,
        url: "https://server.invalid/fresh-token",
        startPositionMs: positionMs,
      }),
    },
  });
  try {
    await h.render();
    await h.click("button[title='Play']");
    await h.flush();
    assert.equal(h.serverPrepares[0][1], 123_000);
    const opened = h.starts.find((entry) => entry.src);
    assert.equal(Number.isInteger(opened.src.startPositionMs), true);
    assert.equal(opened.src.startPositionMs, 123_000);
  } finally {
    await h.dispose();
  }
});

test("after a finished server episode Continue Watching keeps the next episode on that server", async () => {
  const actual = {
    id: "finished-server-session",
    completed: true,
    positionMs: 0,
    actor: "fixture-a",
    src: {
      meta: { id: "older-b", type: "series", name: "Older B" },
      episode: { season: 2, episode: 3 },
      url: "https://server.invalid/episode-3",
      title: "Older B",
      homeServer: {
        connectionId: "jellyfin",
        itemId: "jellyfin-ep-3",
        versionId: "jellyfin-v1",
        quality: "1080p-12",
      },
    },
  };
  const copy = {
    key: "jellyfin:jellyfin-ep-4:jellyfin-v1",
    category: "home-server",
    label: "Older.B.S02E04.mkv",
    sourceLabel: "Jellyfin",
    connectionId: "jellyfin",
    itemId: "jellyfin-ep-4",
    version: { id: "jellyfin-v1", directPlayable: true },
  };
  const created: any[] = [];
  const h = harness(actual, {
    settings: { playbackSourcePreference: "online" },
    item: {
      _id: "older-b",
      type: "series",
      name: "Older B",
      upNext: true,
      state: {
        season: 2,
        episode: 4,
        video_id: "older-b:2:4",
        duration: 600000,
        timeOffset: 0,
      },
    },
    media: {
      connections: [{ id: "jellyfin", provider: "jellyfin", name: "Jellyfin", enabled: true }],
      items: [
        {
          id: "jellyfin-ep-4",
          connectionId: "jellyfin",
          kind: "episode",
          title: "Older B",
          identity: { season: 2, episode: 4 },
          versions: [{ id: "jellyfin-v1", directPlayable: true }],
        },
      ],
      copies: [copy],
      latestActual: actual,
      continuity: decideHomeServerContinuity,
      allows: homeServerContinuityPreferenceAllows,
      createSrc: async (args) => {
        created.push(args);
        return {
          meta: args.meta,
          episode: args.episode,
          url: "https://server.invalid/episode-4-next",
          title: args.meta.name,
          homeServer: {
            connectionId: args.connection.id,
            itemId: args.item.id,
            versionId: args.versionId,
            quality: args.quality ?? "original",
          },
        };
      },
    },
  });
  try {
    await h.render();
    await h.click("button[title='Play']");
    await h.flush();
    assert.equal(
      h.serverPrepares.length,
      0,
      "a finished episode restarts through the server policy",
    );
    assert.equal(created.length, 1);
    assert.deepEqual(created[0].episode, { season: 2, episode: 4 });
    assert.equal(created[0].connection.id, "jellyfin");
    assert.equal(created[0].item.id, "jellyfin-ep-4");
    assert.equal(created[0].quality, "1080p-12");
    const opened = h.starts.find((entry) => entry.src);
    assert.ok(opened);
    assert.equal(opened.src.url, "https://server.invalid/episode-4-next");
    assert.equal(opened.src.episode.episode, 4);
  } finally {
    await h.dispose();
  }
});

test("a failed server copy is not automatically retried by the home-server policy", async () => {
  const actual = {
    id: "finished-server-session",
    completed: true,
    positionMs: 0,
    actor: "fixture-a",
    src: {
      meta: { id: "older-b", type: "series", name: "Older B" },
      episode: { season: 2, episode: 3 },
      url: "https://server.invalid/episode-3",
      title: "Older B",
      homeServer: {
        connectionId: "jellyfin",
        itemId: "jellyfin-ep-3",
        versionId: "jellyfin-v1",
        quality: "original",
      },
    },
  };
  const copy = {
    key: "jellyfin:jellyfin-ep-4:jellyfin-v1",
    category: "home-server",
    label: "Older.B.S02E04.mkv",
    sourceLabel: "Jellyfin",
    connectionId: "jellyfin",
    itemId: "jellyfin-ep-4",
    version: { id: "jellyfin-v1", directPlayable: true },
  };
  let attempts = 0;
  const h = harness(actual, {
    settings: { playbackSourcePreference: "home-server" },
    item: {
      _id: "older-b",
      type: "series",
      name: "Older B",
      upNext: true,
      state: {
        season: 2,
        episode: 4,
        video_id: "older-b:2:4",
        duration: 600000,
        timeOffset: 0,
      },
    },
    media: {
      connections: [{ id: "jellyfin", provider: "jellyfin", name: "Jellyfin", enabled: true }],
      items: [
        {
          id: "jellyfin-ep-4",
          connectionId: "jellyfin",
          kind: "episode",
          title: "Older B",
          identity: { season: 2, episode: 4 },
          versions: [{ id: "jellyfin-v1", directPlayable: true }],
        },
      ],
      copies: [copy],
      latestActual: actual,
      continuity: decideHomeServerContinuity,
      allows: homeServerContinuityPreferenceAllows,
      decide: decidePlaybackSource,
      createSrc: async () => {
        attempts += 1;
        throw new Error("server down");
      },
    },
  });
  try {
    await h.render();
    await h.click("button[title='Play']");
    await h.flush();
    assert.equal(attempts, 1, "the failed copy is attempted once, not again by the policy");
    assert.equal(h.localVersions.length, 1, "the chooser lets the viewer pick by hand");
    assert.equal(h.localVersions[0][0].serverCopies.length, 1);
    assert.equal(
      h.starts.some((entry) => entry.src),
      false,
    );
  } finally {
    await h.dispose();
  }
});

test("a cancelled Continue Watching entry does not open a stale chooser after its server launch fails", async () => {
  let resolveCreate: (value: unknown) => void = () => {};
  let createCalls = 0;
  const copy = {
    key: "jellyfin:jellyfin-ep-3:jellyfin-v1",
    category: "home-server",
    label: "Older.B.S02E03.mkv",
    sourceLabel: "Jellyfin",
    connectionId: "jellyfin",
    itemId: "jellyfin-ep-3",
    version: { id: "jellyfin-v1", directPlayable: true },
  };
  const h = harness(null, {
    settings: { playbackSourcePreference: "home-server" },
    media: {
      connections: [{ id: "jellyfin", provider: "jellyfin", name: "Jellyfin", enabled: true }],
      items: [
        {
          id: "jellyfin-ep-3",
          connectionId: "jellyfin",
          kind: "episode",
          title: "Older B",
          identity: { season: 2, episode: 3 },
          versions: [{ id: "jellyfin-v1", directPlayable: true }],
        },
      ],
      copies: [copy],
      allows: homeServerContinuityPreferenceAllows,
      continuity: () => ({ kind: "none" }),
      decide: decidePlaybackSource,
      createSrc: () => {
        createCalls += 1;
        return new Promise((resolve) => {
          resolveCreate = resolve;
        });
      },
    },
  });
  try {
    await h.render();
    await h.click("button[title='Play']");
    await h.flush();
    assert.equal(createCalls, 1, "the preferred server copy started preparing");
    // The entry is invalidated (profile switch) while preparation is still pending.
    h.profile = "fixture-b";
    resolveCreate({
      meta: { id: "older-b", type: "series", name: "Older B" },
      episode: { season: 2, episode: 3 },
      url: "https://server.invalid/episode-3",
      title: "Older B",
      homeServer: {
        connectionId: "jellyfin",
        itemId: "jellyfin-ep-3",
        versionId: "jellyfin-v1",
        quality: "original",
      },
    });
    await h.flush();
    await h.flush();
    assert.equal(h.localVersions.length, 0, "the stale entry must not open its chooser");
    assert.equal(h.starts.length, 0, "the stale entry must not start playback or another picker");
  } finally {
    await h.dispose();
  }
});

test("a cancelled entry does not open a chooser after home-server continuity fails", async () => {
  const actual = {
    id: "continuity-session",
    completed: true,
    positionMs: 0,
    actor: "fixture-a",
    src: {
      meta: { id: "older-b", type: "series", name: "Older B" },
      episode: { season: 2, episode: 2 },
      url: "https://server.invalid/episode-2",
      title: "Older B",
      homeServer: {
        connectionId: "jellyfin",
        itemId: "jellyfin-ep-2",
        versionId: "jellyfin-v1",
        quality: "original",
      },
    },
  };
  let resolveCreate: (value: unknown) => void = () => {};
  let createCalls = 0;
  const copy = {
    key: "jellyfin:jellyfin-ep-3:jellyfin-v1",
    category: "home-server",
    label: "Older.B.S02E03.mkv",
    sourceLabel: "Jellyfin",
    connectionId: "jellyfin",
    itemId: "jellyfin-ep-3",
    version: { id: "jellyfin-v1", directPlayable: true },
  };
  const h = harness(actual, {
    settings: { playbackSourcePreference: "home-server" },
    item: {
      _id: "older-b",
      type: "series",
      name: "Older B",
      upNext: true,
      state: {
        season: 2,
        episode: 3,
        video_id: "older-b:2:3",
        duration: 600000,
        timeOffset: 0,
      },
    },
    media: {
      connections: [{ id: "jellyfin", provider: "jellyfin", name: "Jellyfin", enabled: true }],
      items: [
        {
          id: "jellyfin-ep-3",
          connectionId: "jellyfin",
          kind: "episode",
          title: "Older B",
          identity: { season: 2, episode: 3 },
          versions: [{ id: "jellyfin-v1", directPlayable: true }],
        },
      ],
      copies: [copy],
      latestActual: actual,
      continuity: decideHomeServerContinuity,
      allows: homeServerContinuityPreferenceAllows,
      decide: decidePlaybackSource,
      createSrc: () => {
        createCalls += 1;
        return new Promise((resolve) => {
          resolveCreate = resolve;
        });
      },
    },
  });
  try {
    await h.render();
    await h.click("button[title='Play']");
    await h.flush();
    assert.equal(createCalls, 1, "continuity picked the next episode on the same server");
    h.profile = "fixture-b";
    resolveCreate({
      meta: { id: "older-b", type: "series", name: "Older B" },
      episode: { season: 2, episode: 3 },
      url: "https://server.invalid/episode-3",
      title: "Older B",
      homeServer: {
        connectionId: "jellyfin",
        itemId: "jellyfin-ep-3",
        versionId: "jellyfin-v1",
        quality: "original",
      },
    });
    await h.flush();
    await h.flush();
    assert.equal(createCalls, 1, "a stale continuity failure must not retry through policy");
    assert.equal(h.localVersions.length, 0);
    assert.equal(h.starts.length, 0);
  } finally {
    await h.dispose();
  }
});

test("an unreadable server index falls through to the normal source picker", async () => {
  const h = harness(null, {
    settings: { playbackSourcePreference: "home-server" },
    media: { matchesError: true },
  });
  try {
    await h.render();
    await h.click("button[title='Play']");
    await h.flush();
    const opened = h.starts.find((entry) => entry.mode);
    assert.ok(opened, "playback continues through the picker instead of hanging");
    assert.deepEqual(opened.mode, { autoPlay: true, resume: true });
  } finally {
    await h.dispose();
  }
});

test("a failed saved server is excluded when the fallback picker opens", async () => {
  const actual = {
    id: "failed-server-session",
    completed: false,
    positionMs: 30_000,
    actor: "fixture-a",
    src: {
      meta: { id: "older-b", type: "series", name: "Older B" },
      episode: { season: 2, episode: 3 },
      url: "https://server.invalid/expired-token",
      title: "Older B",
      homeServer: {
        connectionId: "jellyfin",
        itemId: "jellyfin-ep-3",
        versionId: "jellyfin-v1",
        quality: "original",
      },
    },
  };
  const h = harness(actual, {
    settings: { playbackSourcePreference: "home-server" },
    media: {
      allows: homeServerContinuityPreferenceAllows,
      matchesError: true,
      prepare: async () => {
        throw new Error("This home-server copy is no longer available.");
      },
    },
  });
  try {
    await h.render();
    await h.click("button[title='Play']");
    await h.flush();
    assert.equal(h.serverPrepares.length, 1);
    const opened = h.starts.find((entry) => entry.mode);
    assert.ok(opened, "the fallback opens the automatic picker");
    assert.deepEqual(opened.mode.excludeMediaServerConnections, ["jellyfin"]);
  } finally {
    await h.dispose();
  }
});

test("an anime Continue Watching lookup passes the title IMDb id and mapped episode", async () => {
  const h = harness(null, {
    settings: { playbackSourcePreference: "online" },
    item: {
      _id: "kitsu:99",
      type: "series",
      name: "Anime Fixture",
      altIds: ["tt1234567"],
      state: {
        season: 2,
        episode: 1,
        video_id: "kitsu:99:1",
        duration: 600_000,
        timeOffset: 0,
      },
    },
    media: {
      allows: homeServerContinuityPreferenceAllows,
      decide: decidePlaybackSource,
    },
  });
  h.setResolveVideo(async () => ({
    id: "kitsu:99:1",
    season: 1,
    episode: 1,
    imdbSeason: 2,
    imdbEpisode: 1,
    title: "Episode 1",
  }));
  try {
    await h.render();
    await h.click("button[title='Play']");
    await h.flush();
    const lookup = h.findArgs.find((args) => args.metaId === "kitsu:99");
    assert.ok(lookup, "Continue Watching looks the anime title up on the home server");
    assert.equal(lookup.imdbId, "tt1234567");
    assert.equal(lookup.episode?.imdbSeason, 2);
    assert.equal(lookup.episode?.imdbEpisode, 1);
  } finally {
    await h.dispose();
  }
});

test("browse addon sources from the Continue Watching chooser opens the picker", async () => {
  const copy = {
    key: "jellyfin:jellyfin-ep-3:jellyfin-v1",
    category: "home-server",
    label: "Older.B.S02E03.mkv",
    sourceLabel: "Jellyfin",
    connectionId: "jellyfin",
    itemId: "jellyfin-ep-3",
    version: { id: "jellyfin-v1", directPlayable: true },
  };
  const h = harness(null, {
    settings: { playbackSourcePreference: "online" },
    media: {
      connections: [{ id: "jellyfin", provider: "jellyfin", name: "Jellyfin", enabled: true }],
      items: [
        {
          id: "jellyfin-ep-3",
          connectionId: "jellyfin",
          kind: "episode",
          title: "Older B",
          identity: { season: 2, episode: 3 },
          versions: [{ id: "jellyfin-v1", directPlayable: true }],
        },
      ],
      copies: [copy],
    },
  });
  try {
    await h.render();
    await h.click("button[title='Choose another source']");
    await h.flush();
    assert.equal(h.localVersions.length, 1);
    const payload = h.localVersions[0][0];
    await React.act(async () => {
      payload.onStream?.();
    });
    assert.ok(h.starts.at(-1)?.mode, "the addon source picker opens");
    assert.deepEqual(h.starts.at(-1).mode, { autoPlay: false, resume: false });
  } finally {
    await h.dispose();
  }
});

test("a Continue Watching chooser still opens the addon picker after its card entry advances", async () => {
  const copy = {
    key: "jellyfin:jellyfin-ep-3:jellyfin-v1",
    category: "home-server",
    label: "Older.B.S02E03.mkv",
    sourceLabel: "Jellyfin",
    connectionId: "jellyfin",
    itemId: "jellyfin-ep-3",
    version: { id: "jellyfin-v1", directPlayable: true },
  };
  const h = harness(null, {
    settings: { playbackSourcePreference: "online" },
    media: {
      connections: [{ id: "jellyfin", provider: "jellyfin", name: "Jellyfin", enabled: true }],
      items: [
        {
          id: "jellyfin-ep-3",
          connectionId: "jellyfin",
          kind: "episode",
          title: "Older B",
          identity: { season: 2, episode: 3 },
          versions: [{ id: "jellyfin-v1", directPlayable: true }],
        },
      ],
      copies: [copy],
    },
  });
  try {
    await h.render();
    await h.click("button[title='Choose another source']");
    await h.flush();
    assert.equal(h.localVersions.length, 1);
    const payload = h.localVersions[0][0];
    h.setItem({
      ...h.item,
      upNext: true,
      state: { ...h.item.state, episode: 4, season: 2, video_id: "older-b:2:4" },
    });
    await h.render();
    await React.act(async () => {
      payload.onStream?.();
    });
    const opened = h.starts.at(-1);
    assert.ok(opened?.mode, "the addon source picker opens");
    assert.equal(opened.episode?.season, 2);
    assert.equal(
      opened.episode?.episode,
      3,
      "the picker keeps the episode the chooser was opened for",
    );
    assert.deepEqual(opened.mode, { autoPlay: false, resume: false });
  } finally {
    await h.dispose();
  }
});

test("a Continue Watching chooser catches its action after a viewer change instead of throwing", async () => {
  const copy = {
    key: "jellyfin:jellyfin-ep-3:jellyfin-v1",
    category: "home-server",
    label: "Older.B.S02E03.mkv",
    sourceLabel: "Jellyfin",
    connectionId: "jellyfin",
    itemId: "jellyfin-ep-3",
    version: { id: "jellyfin-v1", directPlayable: true },
  };
  const h = harness(null, {
    settings: { playbackSourcePreference: "online" },
    media: {
      connections: [{ id: "jellyfin", provider: "jellyfin", name: "Jellyfin", enabled: true }],
      items: [
        {
          id: "jellyfin-ep-3",
          connectionId: "jellyfin",
          kind: "episode",
          title: "Older B",
          identity: { season: 2, episode: 3 },
          versions: [{ id: "jellyfin-v1", directPlayable: true }],
        },
      ],
      copies: [copy],
    },
  });
  try {
    await h.render();
    await h.click("button[title='Choose another source']");
    await h.flush();
    const payload = h.localVersions[0][0];
    h.profile = "fixture-b";
    await h.render();
    await React.act(async () => {
      payload.onStream?.();
    });
    await assert.rejects(async () => {
      await payload.onPlayServer?.(copy);
    }, /no longer available/);
    assert.equal(h.starts.length, 0, "a stale viewer cannot start playback or a picker");
    assert.ok(h.toasts.some((message) => message.includes("no longer available")));
  } finally {
    await h.dispose();
  }
});

test("a server copy failure in the Continue Watching chooser reports the error and keeps it open", async () => {
  const copy = {
    key: "jellyfin:jellyfin-ep-3:jellyfin-v1",
    category: "home-server",
    label: "Older.B.S02E03.mkv",
    sourceLabel: "Jellyfin",
    connectionId: "jellyfin",
    itemId: "jellyfin-ep-3",
    version: { id: "jellyfin-v1", directPlayable: true },
  };
  const h = harness(null, {
    settings: { playbackSourcePreference: "online" },
    media: {
      connections: [{ id: "jellyfin", provider: "jellyfin", name: "Jellyfin", enabled: true }],
      items: [
        {
          id: "jellyfin-ep-3",
          connectionId: "jellyfin",
          kind: "episode",
          title: "Older B",
          identity: { season: 2, episode: 3 },
          versions: [{ id: "jellyfin-v1", directPlayable: true }],
        },
      ],
      copies: [copy],
      createSrc: async () => {
        throw new Error("server down");
      },
    },
  });
  try {
    await h.render();
    await h.click("button[title='Choose another source']");
    await h.flush();
    const payload = h.localVersions[0][0];
    await assert.rejects(async () => {
      await payload.onPlayServer?.(copy);
    }, /server down/);
    assert.ok(h.toasts.some((message) => message.includes("server down")));
    assert.equal(h.starts.length, 0);
  } finally {
    await h.dispose();
  }
});
