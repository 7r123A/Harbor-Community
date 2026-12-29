import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { JSDOM } from "jsdom";
import * as React from "react";
import { createRoot } from "react-dom/client";
import * as audioChoice from "../src/lib/player/audio-choice";
import * as playbackHistory from "../src/lib/playback-history";
import * as continuation from "../src/lib/player/continue-playback";
import * as subtitleChoice from "../src/lib/player/subtitle-choice";
import * as trackPreferences from "../src/lib/player/track-preferences";
import * as audioLanguage from "../src/lib/player/audio-language";
import * as language from "../src/lib/subtitles/language";
import { initialPlayerSnapshot, type PlayerStatus, type TrackInfo } from "../src/lib/player/bridge";
import * as localSubtitleAutoload from "../src/lib/subtitles/local-subtitle-autoload";
import { useLocalSubtitleAutoload } from "../src/views/player/hooks/use-local-subtitle-autoload";
import { mpvAudioTrack } from "./helpers/mpv-audio-tracks.ts";

const tracks: TrackInfo[] = [
  {
    id: "1",
    kind: "audio",
    lang: "eng",
    title: "Original",
    label: "Original",
    codec: "AAC (ADVANCED AUDIO CODING)",
    channels: "stereo",
    channelCount: 2,
    selected: true,
  },
  {
    id: "2",
    kind: "audio",
    lang: "ara",
    title: "Commentary",
    label: "Commentary",
    codec: "AAC (ADVANCED AUDIO CODING)",
    channels: "stereo",
    channelCount: 2,
    selected: false,
  },
];
const saved = audioChoice.playbackAudioChoice(tracks[1]);

async function fixture(
  remembered = true,
  savedSubtitle?: subtitleChoice.PlaybackSubtitleChoice,
  options: {
    prefs?: Record<string, unknown>;
    settings?: Record<string, unknown>;
    savedAudio?: ReturnType<typeof audioChoice.playbackAudioChoice>;
  } = {},
) {
  const dom = new JSDOM("<!doctype html><div id='root'></div>");
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  // The hook waits on the window clock; this lets a test turn it.
  dom.window.setTimeout = ((run: () => void, ms: number) =>
    setTimeout(run, ms)) as unknown as typeof dom.window.setTimeout;
  dom.window.clearTimeout = ((id: number) => clearTimeout(id)) as typeof dom.window.clearTimeout;
  const calls: string[] = [];
  const subtitleCalls: (string | null)[] = [];
  const errors: string[] = [];
  const prefs = options.prefs ?? { audioLang: "eng", subsOff: true };
  const bridgeRef = {
    current: {
      setAudioTrack: (id: string) => {
        calls.push(id);
      },
      setAudioNormalize() {},
      setAudioProfile() {},
      setAudioDevice() {},
      setSubDelay() {},
      setSubtitleTrack: (id: string | null) => {
        subtitleCalls.push(id);
      },
    },
  };
  const dependencies: Record<string, unknown> = {
    react: React,
    "@tauri-apps/api/core": {
      invoke: () => {
        throw new Error("Unexpected native request");
      },
    },
    "@/lib/subtitles/language": language,
    "@/lib/subtitles/fetch-into-player": {},
    "@/lib/subtitles/provider-label": {
      subtitleStreamDescriptor: () => null,
      subtitleStreamFilename: () => undefined,
    },
    "@/lib/subtitles/file-hints": { subtitleFileQuery: () => ({}) },
    "@/components/player/subtitle-menu/subtitle-search-store": { publishSubtitleSearch() {} },
    "@/components/player/subtitle-menu/subtitle-context-store": { publishSubtitleContext() {} },
    "@/lib/player-prefs": {
      readPlayerPrefs: () => prefs,
    },
    "@/lib/playback-history": {
      ...playbackHistory,
      readActualPlaybackFor: () => null,
    },
    "@/lib/player/audio-choice": audioChoice,
    "@/lib/player/continue-playback": continuation,
    "@/lib/player/subtitle-choice": subtitleChoice,
    "@/components/lists/list-toast": {
      emitListToast: (message: string) => errors.push(message),
    },
    "@/lib/i18n": { t: (message: string) => message },
    "@/lib/player/mpv-properties": {},
    "@/lib/player/subtitle-delay-scope": { initialDelayForSelectedTrack: () => 0 },
    "@/lib/player/track-preferences": trackPreferences,
    "@/lib/player/audio-language": audioLanguage,
    "@/lib/providers/original-language": { resolveOriginalLanguage: async () => "" },
    "@/lib/providers/tmdb": {},
    "@/lib/subtitles/addon-source": { gatherSubtitleAddons: async () => [] },
    "@/lib/streams/stream-ids": { buildStreamIds: () => [] },
    "@/lib/subtitles/autoload": {
      canStartSubtitleAutoload: () => false,
      subtitleSearchImdbId: () => null,
    },
    "@/lib/subtitles/local-subtitle-autoload": localSubtitleAutoload,
    "./use-local-subtitle-autoload": { useLocalSubtitleAutoload },
    "@/lib/subtitles/autoload-run": {
      SubtitleAutoloadRunCoordinator: class {
        invalidate() {}
      },
    },
    "@/lib/subtitles/anime-numbering": {},
    "@/lib/subtitles/track-selection": { subtitleAutoSelectionSignature: () => "empty" },
    "@/lib/subtitles/added-subs": {},
    "@/lib/player/imported-subs": {},
    "@/lib/subtitles/provider-auth": {},
    "@/lib/subtitles/subtitle-memory": {
      readRememberedSub: () => null,
      subtitleMediaKey: () => "fixture",
      rememberedSubAppliesToStream: () => savedSubtitle != null,
      subtitleStreamKey: () => "release:fixture",
    },
  };
  const source = readFileSync(
    new URL("../src/views/player/hooks/use-track-autoload.ts", import.meta.url),
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports: any = {};
  new Function("require", "exports", code)((id: string) => {
    assert.ok(id in dependencies, `Unexpected module ${id}`);
    return dependencies[id];
  }, exports);
  const src = {
    url: "C:/synthetic/audio.mkv",
    meta: { id: "local:fixture", type: "movie", name: "Fixture" },
    continuation: remembered
      ? {
          sourceKey: "C:/synthetic/audio.mkv",
          actor: playbackHistory.capturePlaybackActor(),
          audioTrack: savedSubtitle ? undefined : (options.savedAudio ?? saved),
          subtitle: savedSubtitle,
        }
      : undefined,
  };
  const settings = {
    preferredAudioLangs: ["English"],
    preferredSubLangs: ["English"],
    trackBlockWords: ["commentary"],
    subProvidersEnabled: { addons: false },
    audioNormalize: false,
    audioProfile: "off",
    rememberAudioTrack: true,
    ...options.settings,
  };
  function Fixture({
    audioTracks,
    firstFrameReady,
    status = "ready",
    subtitleTracks = [],
  }: {
    audioTracks: TrackInfo[];
    firstFrameReady: boolean;
    status?: PlayerStatus;
    subtitleTracks?: TrackInfo[];
  }) {
    exports.useTrackAutoload({
      bridgeRef,
      bridgeKey: "mpv",
      bridgeReady: true,
      src,
      settings,
      engine: "mpv",
      authKey: null,
      snap: {
        ...initialPlayerSnapshot(),
        status,
        durationSec: 360,
        audioTracks,
        subtitleTracks,
        firstFrameReady,
      },
    });
    return null;
  }
  const root = createRoot(document.getElementById("root")!);
  const render = async (
    audioTracks: TrackInfo[],
    firstFrameReady = false,
    status: PlayerStatus = "ready",
    subtitleTracks: TrackInfo[] = [],
  ) =>
    React.act(async () =>
      root.render(
        React.createElement(Fixture, { audioTracks, firstFrameReady, status, subtitleTracks }),
      ),
    );
  const dispose = async () => {
    await React.act(async () => root.unmount());
    dom.window.close();
  };
  return { render, dispose, calls, subtitleCalls, errors, prefs, window: dom.window };
}

test("an exact remembered Commentary choice overrides automatic block words", async () => {
  const f = await fixture();
  try {
    await f.render(tracks);
    assert.deepEqual(f.calls, ["2"]);
  } finally {
    await f.dispose();
  }
});

test("native inactive Commentary restores before decoder enrichment from AAC unknown2 to stereo", async () => {
  const f = await fixture();
  try {
    await f.render(
      tracks.map((track) =>
        track.id === "2" ? { ...track, codec: "AAC", channels: "unknown2" } : track,
      ),
    );
    assert.deepEqual(f.calls, ["2"]);
    await f.render(tracks.map((track) => ({ ...track, selected: track.id === "2" })));
    assert.deepEqual(f.calls, ["2"]);
  } finally {
    await f.dispose();
  }
});

test("automatic fallback still respects commentary filtering without an exact choice", async () => {
  const f = await fixture(false);
  try {
    await f.render(tracks.map((track) => ({ ...track, selected: track.id === "2" })));
    assert.deepEqual(f.calls, ["1"]);
  } finally {
    await f.dispose();
  }
});

test("late semantic track metadata retries exact restoration even when IDs do not change", async () => {
  const f = await fixture();
  try {
    await f.render(tracks.map((track) => ({ ...track, title: undefined, label: undefined })));
    assert.deepEqual(f.calls, []);
    await f.render(tracks);
    assert.deepEqual(f.calls, ["2"]);
  } finally {
    await f.dispose();
  }
});

test("late metadata cannot overwrite a newer manual audio selection", async () => {
  const f = await fixture();
  try {
    const third = {
      ...tracks[0],
      id: "3",
      lang: "fra",
      title: "French",
      label: "French",
      selected: false,
    };
    await f.render([
      ...tracks.map((track) => ({ ...track, title: undefined, label: undefined })),
      third,
    ]);
    assert.deepEqual(f.calls, []);
    await f.render([...tracks, third].map((track) => ({ ...track, selected: track.id === "3" })));
    assert.deepEqual(f.calls, []);
  } finally {
    await f.dispose();
  }
});

test("reordered numeric IDs restore the remembered semantic audio track", async () => {
  const f = await fixture();
  try {
    await f.render(tracks.map((track) => ({ ...track, id: track.id === "1" ? "2" : "1" })));
    assert.deepEqual(f.calls, ["1"]);
    assert.deepEqual(f.errors, []);
  } finally {
    await f.dispose();
  }
});

test("unavailable remembered audio reports once after decoding, without claiming restoration", async () => {
  const f = await fixture();
  try {
    await f.render([tracks[0]]);
    assert.deepEqual(f.errors, []);
    await f.render([tracks[0]], true);
    await f.render([tracks[0]], true);
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.errors, [
      "The saved audio track could not be restored. Choose an audio track.",
    ]);
  } finally {
    await f.dispose();
  }
});

test("natural end does not report a lost remembered audio track", async () => {
  const f = await fixture();
  try {
    await f.render([tracks[0]], true, "ended");
    assert.deepEqual(f.errors, []);
  } finally {
    await f.dispose();
  }
});

test("an empty audio track list does not report a lost remembered audio track", async () => {
  const f = await fixture();
  try {
    await f.render([], true, "playing");
    assert.deepEqual(f.errors, []);
  } finally {
    await f.dispose();
  }
});

test("per-show remembered audio picks the hand-picked same-language track when the setting is on", async () => {
  const picks = [
    {
      ...tracks[0],
      id: "1",
      lang: "eng",
      title: "English 5.1",
      label: "English 5.1",
      codec: "AC3",
      channels: "5.1",
      channelCount: 6,
      selected: true,
    },
    {
      ...tracks[0],
      id: "2",
      lang: "eng",
      title: "English Stereo",
      label: "English Stereo",
      codec: "AAC",
      channels: "stereo",
      channelCount: 2,
      selected: false,
    },
  ];
  const savedTrack = audioChoice.playbackAudioChoice(picks[1]);
  const prefs = { audioLang: "eng", audioTrack: savedTrack, subsOff: true };
  for (const [enabled, expected] of [
    [true, ["2"]],
    [false, []],
  ] as const) {
    const f = await fixture(false, undefined, {
      prefs,
      settings: { rememberAudioTrack: enabled },
    });
    try {
      await f.render(picks);
      assert.deepEqual(f.calls, expected);
    } finally {
      await f.dispose();
    }
  }
});

test("per-show remembered track is refined after late metadata arrives", async () => {
  const picks = [
    {
      ...tracks[0],
      id: "1",
      lang: "eng",
      title: "English 5.1",
      label: "English 5.1",
      codec: "AC3",
      channels: "5.1",
      channelCount: 6,
      selected: true,
    },
    {
      ...tracks[0],
      id: "9",
      lang: "eng",
      title: "English Stereo",
      label: "English Stereo",
      codec: "AAC",
      channels: "stereo",
      channelCount: 2,
      selected: false,
    },
  ];
  const prefs = {
    audioLang: "eng",
    audioTrack: audioChoice.playbackAudioChoice(picks[1]),
    subsOff: true,
  };
  const f = await fixture(false, undefined, { prefs });
  try {
    const bare = picks.map((t) => ({
      ...t,
      title: undefined,
      label: "",
      codec: undefined,
      channels: undefined,
      channelCount: undefined,
    }));
    await f.render(bare);
    assert.deepEqual(f.calls, []);
    await f.render(picks);
    assert.deepEqual(f.calls, ["9"]);
  } finally {
    await f.dispose();
  }
});

test("a cold remembered track stays selected after the decoder warms up real mpv labels", async () => {
  const savedTrack = mpvAudioTrack({
    id: "2",
    lang: "eng",
    title: "English",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
  });
  const prefs = {
    audioLang: "eng",
    audioTrack: audioChoice.rememberedAudioChoice(savedTrack),
    audioTrackUpdatedAt: Date.now(),
    subsOff: true,
  };
  const cold = [
    mpvAudioTrack({
      id: "1",
      lang: "eng",
      title: "English",
      codec: "ac3",
      channels: "5.1",
      channelCount: 6,
      selected: true,
    }),
    mpvAudioTrack({
      id: "2",
      lang: "eng",
      title: "English",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
    }),
  ];
  const warm = [
    mpvAudioTrack({
      id: "1",
      lang: "eng",
      title: "English",
      codec: "ac3",
      channels: "5.1",
      channelCount: 6,
      selected: false,
      warm: true,
    }),
    mpvAudioTrack({
      id: "2",
      lang: "eng",
      title: "English",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      selected: true,
      warm: true,
    }),
  ];
  const f = await fixture(false, undefined, { prefs });
  try {
    await f.render(cold);
    assert.deepEqual(f.calls, ["2"]);
    await f.render(warm);
    assert.deepEqual(f.calls, ["2"], "warming the decoder must not switch back to track 1");
  } finally {
    await f.dispose();
  }
});

test("an unconfirmed remembered audio selection is retried instead of treated as a hand pick", async () => {
  const savedTrack = mpvAudioTrack({
    id: "2",
    lang: "eng",
    title: "English",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
  });
  const prefs = {
    audioLang: "eng",
    audioTrack: audioChoice.rememberedAudioChoice(savedTrack),
    audioTrackUpdatedAt: Date.now(),
    subsOff: true,
  };
  const snap = (selectedId: string, warm = false) => [
    mpvAudioTrack({
      id: "1",
      lang: "eng",
      title: "English",
      codec: "ac3",
      channels: "5.1",
      channelCount: 6,
      selected: selectedId === "1",
      warm,
    }),
    mpvAudioTrack({
      id: "2",
      lang: "eng",
      title: "English",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      selected: selectedId === "2",
      warm,
    }),
  ];
  const f = await fixture(false, undefined, { prefs });
  try {
    await f.render(snap("1"));
    assert.deepEqual(f.calls, ["2"]);
    await f.render(snap("1", true));
    assert.deepEqual(
      f.calls,
      ["2", "2"],
      "the remembered track is requested again until mpv applies it",
    );
    await f.render(snap("2", true));
    assert.deepEqual(f.calls, ["2", "2"], "once track 2 is selected no more switching happens");
  } finally {
    await f.dispose();
  }
});

test("a repeated identical snapshot retries the remembered audio only a bounded number of times", async () => {
  const savedTrack = mpvAudioTrack({
    id: "2",
    lang: "eng",
    title: "English",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
  });
  const prefs = {
    audioLang: "eng",
    audioTrack: audioChoice.rememberedAudioChoice(savedTrack),
    audioTrackUpdatedAt: Date.now(),
    subsOff: true,
  };
  const snap = (selectedId: string, warm = false) => [
    mpvAudioTrack({
      id: "1",
      lang: "eng",
      title: "English",
      codec: "ac3",
      channels: "5.1",
      channelCount: 6,
      selected: selectedId === "1",
      warm,
    }),
    mpvAudioTrack({
      id: "2",
      lang: "eng",
      title: "English",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      selected: selectedId === "2",
      warm,
    }),
  ];
  const f = await fixture(false, undefined, { prefs });
  try {
    await f.render(snap("1"));
    assert.deepEqual(f.calls, ["2"]);
    await f.render(snap("1"));
    assert.deepEqual(f.calls, ["2", "2"], "same snapshot retries while mpv reports track 1");
    await f.render(snap("1"));
    assert.deepEqual(f.calls, ["2", "2", "2"]);
    await f.render(snap("1"));
    assert.deepEqual(f.calls, ["2", "2", "2"], "retries stop after the bounded limit");
    await f.render(snap("2", true));
    assert.deepEqual(f.calls, ["2", "2", "2"]);
  } finally {
    await f.dispose();
  }
});

test("when the pinned track disappears mpv's fallback selection is not mistaken for a hand pick", async () => {
  const savedTrack = mpvAudioTrack({
    id: "2",
    lang: "eng",
    title: "English",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
  });
  const prefs = {
    audioLang: "eng",
    audioTrack: audioChoice.rememberedAudioChoice(savedTrack),
    audioTrackUpdatedAt: Date.now(),
    subsOff: true,
  };
  const snap = (selectedId: string, warm = false, includeSecond = true) => [
    mpvAudioTrack({
      id: "1",
      lang: "eng",
      title: "English",
      codec: "ac3",
      channels: "5.1",
      channelCount: 6,
      selected: selectedId === "1",
      warm,
    }),
    ...(includeSecond
      ? [
          mpvAudioTrack({
            id: "2",
            lang: "eng",
            title: "English",
            codec: "aac",
            channels: "stereo",
            channelCount: 2,
            selected: selectedId === "2",
            warm,
          }),
        ]
      : []),
  ];
  const f = await fixture(false, undefined, { prefs });
  try {
    await f.render(snap("1"));
    assert.deepEqual(f.calls, ["2"]);
    await f.render(snap("1", false, false));
    assert.deepEqual(f.calls, ["2"]);
    await f.render(snap("1", true));
    assert.deepEqual(f.calls, ["2", "2"], "the track is resolved again once it is back");
  } finally {
    await f.dispose();
  }
});

test("reloading the same URL re-applies the remembered track when mpv reuses track IDs", async () => {
  const savedTrack = mpvAudioTrack({
    id: "2",
    lang: "eng",
    title: "English",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
  });
  const prefs = {
    audioLang: "eng",
    audioTrack: audioChoice.rememberedAudioChoice(savedTrack),
    audioTrackUpdatedAt: Date.now(),
    subsOff: true,
  };
  const snap = (selectedId: string, warm = false) => [
    mpvAudioTrack({
      id: "1",
      lang: "eng",
      title: "English",
      codec: "ac3",
      channels: "5.1",
      channelCount: 6,
      selected: selectedId === "1",
      warm,
    }),
    mpvAudioTrack({
      id: "2",
      lang: "eng",
      title: "English",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      selected: selectedId === "2",
      warm,
    }),
  ];
  const f = await fixture(false, undefined, { prefs });
  try {
    await f.render(snap("1"));
    await f.render(snap("2", true));
    assert.deepEqual(f.calls, ["2"]);
    // A reload of the same address starts again with mpv's default track 1 and reused IDs.
    await f.render([], false, "loading");
    await f.render(snap("1"));
    assert.deepEqual(f.calls, ["2", "2"], "the reloaded file restores the remembered track again");
    await f.render(snap("2", true));
    assert.deepEqual(f.calls, ["2", "2"]);
  } finally {
    await f.dispose();
  }
});

test("a cold remembered track without a title also stays selected after warming", async () => {
  const savedTrack = mpvAudioTrack({
    id: "2",
    lang: "eng",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
  });
  assert.equal(savedTrack.title, undefined);
  const prefs = {
    audioLang: "eng",
    audioTrack: audioChoice.rememberedAudioChoice(savedTrack),
    audioTrackUpdatedAt: Date.now(),
    subsOff: true,
  };
  const cold = [
    mpvAudioTrack({
      id: "1",
      lang: "eng",
      codec: "ac3",
      channels: "5.1",
      channelCount: 6,
      selected: true,
    }),
    mpvAudioTrack({ id: "2", lang: "eng", codec: "aac", channels: "stereo", channelCount: 2 }),
  ];
  const warm = [
    mpvAudioTrack({
      id: "1",
      lang: "eng",
      codec: "ac3",
      channels: "5.1",
      channelCount: 6,
      selected: false,
      warm: true,
    }),
    mpvAudioTrack({
      id: "2",
      lang: "eng",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      selected: true,
      warm: true,
    }),
  ];
  const f = await fixture(false, undefined, { prefs });
  try {
    await f.render(cold);
    assert.deepEqual(f.calls, ["2"]);
    await f.render(warm);
    assert.deepEqual(f.calls, ["2"]);
  } finally {
    await f.dispose();
  }
});

test("Forget drops the pinned remembered track and restores usual language audio", async () => {
  const savedTrack = mpvAudioTrack({
    id: "2",
    lang: "eng",
    title: "English",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
  });
  const prefs: Record<string, unknown> = {
    audioLang: "eng",
    audioTrack: audioChoice.rememberedAudioChoice(savedTrack),
    audioTrackUpdatedAt: Date.now(),
    subsOff: true,
  };
  const cold = [
    mpvAudioTrack({
      id: "1",
      lang: "eng",
      title: "English",
      codec: "ac3",
      channels: "5.1",
      channelCount: 6,
      selected: true,
    }),
    mpvAudioTrack({
      id: "2",
      lang: "eng",
      title: "English",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
    }),
  ];
  const warm = [
    mpvAudioTrack({
      id: "1",
      lang: "eng",
      title: "English",
      codec: "ac3",
      channels: "5.1",
      channelCount: 6,
      selected: false,
      warm: true,
    }),
    mpvAudioTrack({
      id: "2",
      lang: "eng",
      title: "English",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      selected: true,
      warm: true,
    }),
  ];
  const f = await fixture(false, undefined, { prefs });
  try {
    await f.render(cold);
    assert.deepEqual(f.calls, ["2"]);
    await f.render(warm);
    assert.deepEqual(f.calls, ["2"]);

    prefs.audioLang = undefined;
    prefs.audioTrack = undefined;
    prefs.audioTrackUpdatedAt = undefined;
    prefs.audioPreferenceResetAt = Date.now() + 1;
    await React.act(async () => {
      f.window.dispatchEvent(
        new f.window.CustomEvent("harbor:audio-memory-changed", {
          detail: { metaId: "local:fixture", reason: "forget" },
        }),
      );
    });
    assert.deepEqual(f.calls, ["2", "1"], "forgetting while pinned switches to usual audio");
  } finally {
    await f.dispose();
  }
});

test("a provisional remembered pin is dropped when later metadata disqualifies it", async () => {
  const savedTrack = mpvAudioTrack({
    id: "1",
    lang: "eng",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
  });
  const prefs = {
    audioLang: "eng",
    audioTrack: audioChoice.rememberedAudioChoice(savedTrack),
    audioTrackUpdatedAt: Date.now(),
    subsOff: true,
  };
  const incomplete = [
    mpvAudioTrack({
      id: "1",
      lang: "eng",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      selected: true,
    }),
    mpvAudioTrack({ id: "2", lang: "eng", codec: "unknown", channels: "unknown" }),
  ];
  const completed = [
    mpvAudioTrack({
      id: "1",
      lang: "eng",
      title: "Director Commentary",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      selected: true,
      warm: true,
    }),
    mpvAudioTrack({
      id: "2",
      lang: "eng",
      title: "English Stereo",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      warm: true,
    }),
  ];
  const f = await fixture(false, undefined, { prefs });
  try {
    await f.render(incomplete);
    assert.deepEqual(f.calls, []);
    await f.render(completed);
    assert.deepEqual(
      f.calls,
      ["2"],
      "new metadata revealing a block-listed title invalidates the provisional pin",
    );
  } finally {
    await f.dispose();
  }
});

test("a single untagged untitled track does not warn about restore", async () => {
  const untitled = mpvAudioTrack({
    id: "1",
    lang: "und",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
    warm: true,
  });
  const f = await fixture(true, undefined, {
    savedAudio: audioChoice.playbackAudioChoice(untitled),
  });
  try {
    await f.render([untitled], true, "playing");
    assert.deepEqual(f.errors, []);
  } finally {
    await f.dispose();
  }
});

test("untagged language-only titles restore instead of warning", async () => {
  const english = mpvAudioTrack({
    id: "1",
    lang: undefined,
    title: "English",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: false,
    warm: true,
  });
  const japanese = mpvAudioTrack({
    id: "2",
    lang: undefined,
    title: "Japanese",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
    warm: true,
  });
  const f = await fixture(true, undefined, {
    savedAudio: audioChoice.playbackAudioChoice(japanese),
  });
  try {
    await f.render([english, japanese], true, "playing");
    assert.deepEqual(f.errors, []);
  } finally {
    await f.dispose();
  }
});

test("a remembered Japanese track does not warn when the same language plays in E-AC-3", async () => {
  const saved = mpvAudioTrack({
    id: "2",
    lang: "jpn",
    title: "Japanese",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
  });
  const prefs = {
    audioLang: "jpn",
    audioTrack: audioChoice.rememberedAudioChoice(saved),
    audioTrackUpdatedAt: Date.now(),
    subsOff: true,
  };
  const f = await fixture(false, undefined, { prefs });
  try {
    await f.render(
      [
        mpvAudioTrack({
          id: "1",
          lang: "jpn",
          title: "Japanese",
          codec: "eac3",
          channels: "5.1",
          channelCount: 6,
          selected: true,
          warm: true,
        }),
      ],
      true,
      "playing",
    );
    assert.deepEqual(f.errors, []);
  } finally {
    await f.dispose();
  }
});

test("a successful manual pick of an untagged untitled track does not warn about restore", async () => {
  const untagged = [
    mpvAudioTrack({
      id: "1",
      lang: "und",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      selected: true,
      warm: true,
    }),
    mpvAudioTrack({
      id: "2",
      lang: "und",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      warm: true,
    }),
  ];
  const prefs: Record<string, unknown> = { audioLang: "eng", subsOff: true };
  const f = await fixture(false, undefined, { prefs });
  try {
    await f.render(untagged, true);
    prefs.audioLang = undefined;
    prefs.audioTrack = audioChoice.rememberedAudioChoice(untagged[1]);
    prefs.audioTrackUpdatedAt = Date.now();
    await React.act(async () => {
      f.window.dispatchEvent(
        new f.window.CustomEvent("harbor:audio-memory-changed", {
          detail: { metaId: "local:fixture", reason: "manual" },
        }),
      );
    });
    await f.render(
      untagged.map((track) => ({ ...track, selected: track.id === "2" })),
      true,
    );
    assert.deepEqual(f.errors, []);
  } finally {
    await f.dispose();
  }
});

test("a manual pick sentinel survives a transitional snapshot with no selected track", async () => {
  const commentary = mpvAudioTrack({
    id: "2",
    lang: "eng",
    title: "Commentary",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
  });
  const prefs = {
    audioLang: "eng",
    audioTrack: audioChoice.rememberedAudioChoice(commentary),
    audioTrackUpdatedAt: Date.now(),
    subsOff: true,
  };
  const snap = (selectedId: string | null, changedTitle = false, warm = false) => [
    mpvAudioTrack({
      id: "1",
      lang: "eng",
      title: "English 5.1",
      codec: "ac3",
      channels: "5.1",
      channelCount: 6,
      selected: selectedId === "1",
      warm,
    }),
    mpvAudioTrack({
      id: "2",
      lang: "eng",
      title: changedTitle ? "Different Commentary" : "Commentary",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      selected: selectedId === "2",
      warm,
    }),
  ];
  const f = await fixture(false, undefined, { prefs });
  try {
    await f.render(snap("1"));
    assert.deepEqual(f.calls, ["2"]);
    await f.render(snap("2", false, true), true);
    assert.deepEqual(f.calls, ["2"]);
    await React.act(async () => {
      f.window.dispatchEvent(
        new f.window.CustomEvent("harbor:audio-memory-changed", {
          detail: { metaId: "local:fixture", reason: "manual" },
        }),
      );
    });
    f.calls.length = 0;
    // mpv publishes tracks but no selected track while metadata changes.
    await f.render(snap(null, true), true);
    assert.deepEqual(f.calls, [], "automatic resolution must not override the pending manual pick");
    assert.deepEqual(f.errors, []);
  } finally {
    await f.dispose();
  }
});

test("a manual audio pick made before metadata enrichment is not overwritten by per-show memory", async () => {
  const picks = [
    {
      ...tracks[0],
      id: "1",
      lang: "eng",
      title: "English 5.1",
      label: "English 5.1",
      codec: "AC3",
      channels: "5.1",
      channelCount: 6,
      selected: true,
    },
    {
      ...tracks[0],
      id: "9",
      lang: "eng",
      title: "English Stereo",
      label: "English Stereo",
      codec: "AAC",
      channels: "stereo",
      channelCount: 2,
      selected: false,
    },
    {
      ...tracks[1],
      id: "3",
      lang: "eng",
      title: "Director Commentary",
      label: "Director Commentary",
      codec: "AAC",
      channels: "stereo",
      channelCount: 2,
      selected: false,
    },
  ];
  const prefs = {
    audioLang: "eng",
    audioTrack: audioChoice.playbackAudioChoice(picks[1]),
    subsOff: true,
  };
  const f = await fixture(false, undefined, { prefs });
  try {
    const bare = picks.map((t) => ({
      ...t,
      title: undefined,
      label: "",
      codec: undefined,
      channels: undefined,
      channelCount: undefined,
    }));
    await f.render(bare);
    assert.deepEqual(f.calls, []);
    await f.render(bare.map((t) => ({ ...t, selected: t.id === "3" })));
    assert.deepEqual(f.calls, []);
    await f.render(picks.map((t) => ({ ...t, selected: t.id === "3" })));
    assert.deepEqual(f.calls, []);
  } finally {
    await f.dispose();
  }
});

const fetchedSubtitle: TrackInfo = {
  id: "s1",
  kind: "subtitle",
  lang: "eng",
  label: "English",
  external: true,
  subId: "addon-eng",
  provider: "Addon",
  selected: false,
};
// What the playback history keeps of a downloaded subtitle: who it is, not where it lies.
const savedSubtitle: subtitleChoice.PlaybackSubtitleChoice = {
  external: true,
  lang: "eng",
  subId: "addon-eng",
  provider: "Addon",
};
const LOST = "The saved subtitle could not be restored. Choose a subtitle.";

test("a saved subtitle that is still being fetched is not called lost", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const f = await fixture(true, savedSubtitle);
  try {
    await f.render(tracks, true, "playing");
    await React.act(async () => mock.timers.tick(3_000));
    assert.deepEqual(f.errors, []);
    await f.render(tracks, true, "playing", [fetchedSubtitle]);
    assert.deepEqual(f.subtitleCalls, ["s1"]);
    await React.act(async () => mock.timers.tick(30_000));
    assert.deepEqual(f.errors, []);
  } finally {
    await f.dispose();
    mock.timers.reset();
  }
});

test("a saved subtitle that never comes is reported once", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const f = await fixture(true, savedSubtitle);
  try {
    await f.render(tracks, true, "playing");
    await React.act(async () => mock.timers.tick(13_000));
    assert.deepEqual(f.errors, [LOST]);
    await f.render(tracks, true, "playing", [{ ...fetchedSubtitle, id: "s2", subId: "other" }]);
    await React.act(async () => mock.timers.tick(30_000));
    assert.deepEqual(f.errors, [LOST]);
  } finally {
    await f.dispose();
    mock.timers.reset();
  }
});
