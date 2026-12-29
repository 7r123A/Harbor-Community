import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { evaluateModule, withDomPage } from "./helpers/module-dom.ts";

const HASH = "0123456789abcdef0123456789abcdef01234567";
const REMOTE = "http://nas:11470";
const LOCAL = "http://127.0.0.1:39000/stream";

type Setup = {
  reachable?: boolean;
  strict?: boolean;
  localAllowed?: boolean;
  files?: { idx: number; name: string; length: number }[] | null;
};

/** Presses Play on a magnet link while a remote streaming server is set up. */
async function playMagnet({
  reachable = false,
  strict = false,
  localAllowed = true,
  files = [{ idx: 0, name: "film.mkv", length: 9 }],
}: Setup) {
  const played: string[] = [];
  const log: string[] = [];
  await withDomPage(async ({ window, document, render, act }) => {
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    const icon = () => null;
    const { MagnetCard } = evaluateModule("src/components/search/magnet-card.tsx", {
      "lucide-react": { AlertCircle: icon, FileVideo: icon, Loader2: icon, Magnet: icon },
      "@/components/icons/play-filled": { Play: icon },
      "parse-torrent-title": { parse: () => ({}) },
      "@/lib/stremio-server": {
        awaitRemoteServerReady: async () => reachable,
        remoteStreamServerStrict: () => strict,
        remoteStreamServerUrl: () => REMOTE,
      },
      "@/lib/torrent/magnet": {
        parseMagnet: () => ({ infoHash: HASH, trackers: [], name: null }),
      },
      "@/lib/torrent/stremio-stream": {
        buildTorrentStreamUrl: () => `${REMOTE}/${HASH}/0`,
        createAndListFiles: async () => files && { files, guessedFileIdx: null },
        isVideoFile: () => true,
        localTorrentAllowed: () => localAllowed,
        torrentsDisabled: () => false,
      },
      "@/lib/torrent/local-engine": {
        lastEngineAddError: () => null,
        scheduleAbandonedTorrentRemoval() {},
        torrentEngineAdd: async () => {
          log.push("local add");
          return { info_hash: HASH, stream_base: LOCAL, files: files ?? [] };
        },
        torrentEngineSelect: async () => {},
        torrentEngineStatus: async () => ({ ready: true }),
      },
      "@/lib/search": { searchCinemeta: async () => [] },
      "@/lib/cinemeta": { meta: async () => null },
      "./result-poster": { ResultPoster: icon },
      "@/lib/view": { useView: () => ({ openPlayer: (src: any) => played.push(src.url) }) },
      "@/lib/i18n": {
        useT: () => (key: string) => {
          if (/not reachable/.test(key)) log.push("unreachable");
          if (/No playable/.test(key)) log.push("no video");
          return key;
        },
      },
      "@/lib/release-info": { releaseYear: () => null },
    });
    await render(<MagnetCard raw={`magnet:?xt=urn:btih:${HASH}`} onClose={() => {}} />);
    await act(async () => {
      document.querySelector<HTMLButtonElement>("button")!.click();
      for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
    });
  });
  return { played, log };
}

test("a magnet link plays from the remote server while that answers", async () => {
  const { played, log } = await playMagnet({ reachable: true });
  assert.deepEqual(played, [`${REMOTE}/${HASH}/0`]);
  assert.deepEqual(log, []);
});

test("a magnet link plays on this device when the remote server is away", async () => {
  const { played, log } = await playMagnet({});
  assert.deepEqual(played, [`${LOCAL}/${HASH}/0`]);
  assert.deepEqual(log, ["local add"]);
});

for (const [why, setup] of [
  ["the server is used exclusively", { strict: true }],
  ["torrents on this device are off", { localAllowed: false }],
] as const) {
  test(`a magnet link stays off this device when ${why}`, async () => {
    const { played, log } = await playMagnet(setup);
    assert.deepEqual(played, []);
    assert.deepEqual(log, ["unreachable"]);
  });
}

test("a server that could not open the torrent is not taken for one without a video", async () => {
  const { played, log } = await playMagnet({ reachable: true, files: null });
  assert.deepEqual(played, []);
  assert.deepEqual(log, []);
});
