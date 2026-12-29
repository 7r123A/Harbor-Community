import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

const h = React.createElement;
const meta = { id: "tt0149460", type: "series", name: "Futurama" };
const currentEpisode = { season: 1, episode: 1, name: "Space Pilot 3000" };
const nextEpisode = { season: 1, episode: 2, name: "The Series Has Landed" };
const copy = {
  key: "jellyfin:ep2:v1",
  category: "home-server",
  label: "v1",
  sourceLabel: "jellyfin",
  connectionId: "jellyfin",
  itemId: "ep2",
  version: { id: "v1", directPlayable: true },
};
const serverSrc = {
  url: "server-next",
  meta,
  episode: nextEpisode,
  startPositionMs: 0,
  homeServer: { connectionId: "jellyfin" },
};

async function episodePanelPlay({
  decision = { kind: "home-server", copy },
  serverFails = false,
}: {
  decision?: { kind: string; copy?: typeof copy };
  serverFails?: boolean;
} = {}) {
  const calls = {
    plan: [] as any[],
    server: [] as any[],
    replaced: [] as any[],
    picked: [] as any[],
    local: [] as any[],
    close: 0,
  };
  const settings = {
    instantPlay: true,
    localPlaybackMode: "ask",
    seasonSourceLock: true,
    autoPreDownloadNotifications: false,
    playbackSourcePreference: "online",
    preferredMediaServerId: null,
  };
  await withDomPage(async (page) => {
    page.window.HTMLElement.prototype.scrollTo = () => {};
    const { EpisodePanel } = evaluateModule(
      "src/components/player/episode-panel/index.tsx",
      quietImports({
        "@/lib/i18n": { useT: () => (key: string) => key },
        "@/lib/settings": { useSettings: () => ({ settings, update() {} }) },
        "@/lib/view": {
          usePlayerNavigation: () => ({
            openPicker: (...args: any[]) => calls.picked.push(args),
            replacePlayerSrc: (src: any) => calls.replaced.push(src),
          }),
        },
        "@/lib/queue": { useQueue: () => [], queueItemAfter: () => null },
        "@/lib/debrid/registry": { useDebridClients: () => [] },
        "@/lib/back-intercept": { pushBackHandler: () => () => {} },
        "@/lib/download/downloads-store": {
          downloadsSnapshot: () => [],
          cancelDownload() {},
          enqueueDownload() {},
        },
        "./use-anime-entries": {
          useAnimeEntryBrowser: () => ({
            entries: [],
            browsing: false,
            activeMeta: null,
            activeId: null,
            browse() {},
            prevEntry: null,
            nextEntry: null,
          }),
        },
        "./use-season-browser": {
          useSeasonBrowser: () => ({
            seasons: [1],
            season: 1,
            setSeason() {},
            episodes: [currentEpisode, nextEpisode],
            loading: false,
            imdbRatings: new Map(),
            absoluteFor: (n: number) => n,
          }),
        },
        "./use-panel-swipe": { usePanelSwipe: () => {} },
        "./queue-mode": {
          episodePanelQueueMode: () => ({ followQueue: false, canChooseQueue: false }),
        },
        "./pre-download-next": { PreDownloadNextEpisode: () => null },
        "./pre-download-toast-queue": {
          visiblePreDownloadToast: () => null,
          dismissPreDownloadToast() {},
          enqueuePreDownloadToast() {},
          preDownloadToastDurationMs: () => 0,
        },
        "./episode-row": {
          EpisodeRow: ({ episode, onPlay }: any) =>
            h("button", { "data-ep": episode.episode, onClick: onPlay }, episode.name),
        },
        "@/lib/local-library/playback": {
          playLocalAware: (args: any) => calls.local.push(args),
        },
        "@/lib/local-library/player-src": { localPlayerSrc: () => ({}) },
        "@/lib/local-library/episode-playback": {
          planSeriesEpisodePlayback: async (args: any) => {
            calls.plan.push(args);
            return {
              decision,
              local: [],
              connections: [],
              serverItems: [],
              serverCopies: decision.kind === "home-server" ? [copy] : [],
              identity: { imdbId: "tt0149460" },
            };
          },
          createServerCopyPlayerSrc: async (...args: any[]) => {
            calls.server.push(args);
            if (serverFails) throw new Error("server unavailable");
            return serverSrc;
          },
        },
      }),
    );
    await page.render(
      h(EpisodePanel, {
        open: true,
        onClose: () => calls.close++,
        onOpen() {},
        handleRef: React.createRef(),
        handleVisible: false,
        meta,
        queueSessionAvailable: false,
        queuePlaybackEnabled: false,
        currentEpisode,
        currentStreamUrl: "http://127.0.0.1:18096/Videos/ep1/stream",
        currentServerId: "jellyfin",
        currentImdbId: "tt0149460",
      }),
    );
    const row = page.document.querySelector<HTMLButtonElement>('button[data-ep="2"]')!;
    await page.act(async () => {
      row.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    await page.act(async () => {
      await Promise.resolve();
    });
  });
  return calls;
}

test("episode panel manual play uses the current home server copy", async () => {
  const calls = await episodePanelPlay();
  assert.equal(calls.plan.length, 1);
  assert.equal(calls.plan[0].meta.id, "tt0149460");
  assert.deepEqual(calls.plan[0].episode, nextEpisode);
  assert.equal(calls.plan[0].imdbId, "tt0149460");
  assert.equal(calls.plan[0].currentServerId, "jellyfin");
  assert.equal(calls.plan[0].settings.playbackSourcePreference, "online");
  assert.deepEqual(calls.server[0][1], copy);
  assert.equal(calls.replaced.length, 1);
  assert.equal(calls.replaced[0], serverSrc);
  assert.equal(calls.close, 1);
  assert.equal(calls.picked.length, 0);
  assert.equal(calls.local.length, 0);
});

test("episode panel manual play keeps the local/stream flow when the server copy fails", async () => {
  const calls = await episodePanelPlay({ serverFails: true });
  assert.equal(calls.replaced.length, 0);
  assert.equal(calls.picked.length, 0);
  assert.equal(calls.local.length, 1);
  assert.equal(calls.close, 0);
});
