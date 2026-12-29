import assert from "node:assert/strict";
import test from "node:test";
import {
  playbackAudioChoice,
  rememberedAudioChoice,
  type PlaybackAudioChoice,
} from "../src/lib/player/audio-choice.ts";
import {
  chooseAudioTrack,
  initialTrackSelector,
  trackPreferences,
} from "../src/lib/player/track-preferences.ts";
import {
  clearRememberedAudioChoice,
  forgetRememberedAudioTracks,
  readPlayerPrefs,
  rememberManualAudioChoice,
  writePlayerPrefs,
} from "../src/lib/player-prefs.ts";
import { playbackSourceKey } from "../src/lib/playback-history.ts";
import { rememberTmdbImdbPair } from "../src/lib/providers/tmdb/tmdb-imdb-resolve.ts";
import type { TrackInfo } from "../src/lib/player/bridge.ts";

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
    get length() {
      return values.size;
    },
    key: (index: number) => Array.from(values.keys())[index] ?? null,
  },
});
function activeProfile(id: string) {
  values.set(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId: id,
      profiles: [{ id: "p1", isPrimary: true }, { id: "p2" }],
    }),
  );
}
activeProfile("p1");

const audio = (id: string, title: string, patch: Partial<TrackInfo> = {}): TrackInfo => ({
  id,
  kind: "audio",
  lang: "eng",
  title,
  label: title,
  codec: "AAC",
  channels: "stereo",
  channelCount: 2,
  selected: id === "1",
  ...patch,
});

const picks = [
  audio("1", "English 5.1", { codec: "AC3", channels: "5.1", channelCount: 6 }),
  audio("2", "English Stereo"),
  audio("3", "Director Commentary"),
];

const settings = (rememberAudioTrack: boolean) =>
  ({
    preferredAudioLangs: ["English"],
    preferredSubLangs: ["English"],
    preferredLanguages: ["English"],
    trackBlockWords: ["commentary"],
    preferEmbeddedSubs: false,
    subtitlesOffByDefault: false,
    forcedSubsWhenNativeAudio: false,
    subtitleAutoUpgrade: false,
    rememberAudioTrack,
  }) as never;

const src = {
  url: "https://example.test/audio-memory.mkv",
  meta: { id: "tt-audio-memory", type: "series", name: "Fixture" },
  episode: { season: 1, episode: 2 },
} as never;

test("legacy shared audio prefs migrate once to the active profile and out of the shared entry", () => {
  const legacyTrack = playbackAudioChoice(picks[1]);
  values.set(
    "harbor.player.prefs.v1",
    JSON.stringify({
      "tt-legacy-audio": {
        audioLang: "eng",
        audioTrack: legacyTrack,
        rate: 1.25,
        updatedAt: 10,
      },
    }),
  );
  const migrated = readPlayerPrefs("tt-legacy-audio");
  assert.equal(migrated?.audioLang, "eng");
  assert.deepEqual(migrated?.audioTrack, legacyTrack);
  assert.equal(migrated?.rate, 1.25);
  const stored = JSON.parse(values.get("harbor.player.audio.v1.p1")!);
  assert.deepEqual(stored["tt-legacy-audio"].audioTrack, legacyTrack);
  const shared = JSON.parse(values.get("harbor.player.prefs.v1")!);
  assert.equal(shared["tt-legacy-audio"].audioTrack, undefined);
  assert.equal(shared["tt-legacy-audio"].audioLang, undefined);
  assert.equal(shared["tt-legacy-audio"].rate, 1.25);

  activeProfile("p2");
  assert.equal(readPlayerPrefs("tt-legacy-audio")?.audioTrack, undefined);
  activeProfile("p1");
  assert.deepEqual(readPlayerPrefs("tt-legacy-audio")?.audioTrack, legacyTrack);
});

test("manual audio choice stores the track when enabled and clears it when disabled", () => {
  rememberManualAudioChoice("tt-audio-manual-on", picks[1], true);
  assert.deepEqual(
    readPlayerPrefs("tt-audio-manual-on")?.audioTrack,
    playbackAudioChoice(picks[1]),
  );
  assert.equal(readPlayerPrefs("tt-audio-manual-on")?.audioLang, "eng");
  assert.ok((readPlayerPrefs("tt-audio-manual-on")?.audioTrackUpdatedAt ?? 0) > 0);

  rememberManualAudioChoice("tt-audio-manual-on", picks[0], false);
  assert.equal(readPlayerPrefs("tt-audio-manual-on")?.audioTrack, undefined);
  assert.equal(readPlayerPrefs("tt-audio-manual-on")?.audioTrackUpdatedAt, undefined);
  assert.equal(readPlayerPrefs("tt-audio-manual-on")?.audioLang, "eng");
  assert.ok((readPlayerPrefs("tt-audio-manual-on")?.audioPreferenceResetAt ?? 0) > 0);

  rememberManualAudioChoice("tt-audio-manual-off-only", picks[0], false);
  assert.equal(readPlayerPrefs("tt-audio-manual-off-only")?.audioTrack, undefined);
  assert.equal(readPlayerPrefs("tt-audio-manual-off-only")?.audioLang, "eng");
});

test("turning track memory off clears exact tracks for the active profile and preserves languages", () => {
  const metaId = "tt-audio-setting-off";
  const otherMeta = "tt-audio-setting-off-other";
  activeProfile("p1");
  rememberManualAudioChoice(metaId, picks[2], true);
  rememberManualAudioChoice(otherMeta, picks[1], true);
  activeProfile("p2");
  rememberManualAudioChoice(metaId, picks[1], true);
  activeProfile("p1");

  const before = Date.now();
  forgetRememberedAudioTracks();
  const prefs = readPlayerPrefs(metaId);
  assert.equal(prefs?.audioTrack, undefined);
  assert.equal(prefs?.audioTrackUpdatedAt, undefined);
  assert.equal(prefs?.audioLang, "eng", "remembered language survives disabling track memory");
  assert.ok((prefs?.audioPreferenceResetAt ?? 0) >= before);
  assert.equal(readPlayerPrefs(otherMeta)?.audioTrack, undefined);
  assert.equal(readPlayerPrefs(otherMeta)?.audioLang, "eng");

  // An older same-source session choice cannot bring the old track back after re-enabling.
  const oldSession = playbackAudioChoice(picks[2]);
  const afterReenable = chooseAudioTrack(picks, {
    audioLangs: ["English"],
    allow: (tracks) => tracks,
    rememberedAudio: oldSession,
    rememberedAudioAt: before - 1,
    prefs: readPlayerPrefs(metaId),
    rememberAudioTrack: true,
  });
  assert.equal(afterReenable?.id, "1");

  // Another profile's memory is untouched, and a fresh hand pick after re-enabling works.
  activeProfile("p2");
  assert.equal(readPlayerPrefs(metaId)?.audioTrack?.title, "English Stereo");
  activeProfile("p1");
  rememberManualAudioChoice(metaId, picks[1], true);
  assert.equal(readPlayerPrefs(metaId)?.audioTrack?.title, "English Stereo");
});

test("an unreadable profile store does not let another profile take legacy audio", () => {
  values.clear();
  activeProfile("p1");
  const legacyTrack = playbackAudioChoice(picks[1]);
  values.set("harbor.player.audio.v1.broken", "{not-json");
  values.set(
    "harbor.player.audio.v1.p2",
    JSON.stringify({
      "tt-audio-owned": { audioLang: "eng", audioTrack: legacyTrack, updatedAt: 10 },
    }),
  );
  values.set(
    "harbor.player.prefs.v1",
    JSON.stringify({
      "tt-audio-owned": { audioLang: "eng", audioTrack: legacyTrack, updatedAt: 10 },
    }),
  );
  const prefs = readPlayerPrefs("tt-audio-owned");
  assert.equal(prefs?.audioTrack, undefined, "legacy audio owned by p2 must not migrate to p1");
  assert.equal(
    JSON.parse(values.get("harbor.player.audio.v1.p1") ?? "{}")["tt-audio-owned"],
    undefined,
  );
});

test("turning track memory off for a profile that is not open clears only that profile", () => {
  const metaId = "tt-audio-offline-profile";
  activeProfile("p1");
  rememberManualAudioChoice(metaId, picks[2], true);
  activeProfile("p2");
  rememberManualAudioChoice(metaId, picks[1], true);

  const before = Date.now();
  forgetRememberedAudioTracks("p1");
  assert.equal(readPlayerPrefs(metaId)?.audioTrack?.title, "English Stereo");
  activeProfile("p1");
  const cleared = readPlayerPrefs(metaId);
  assert.equal(cleared?.audioTrack, undefined);
  assert.equal(cleared?.audioTrackUpdatedAt, undefined);
  assert.equal(cleared?.audioLang, "eng");
  assert.ok((cleared?.audioPreferenceResetAt ?? 0) >= before);
  activeProfile("p2");
});

test("a hand pick in another profile does not leak into this profile", () => {
  const metaId = "tt-audio-profiles";
  activeProfile("p1");
  rememberManualAudioChoice(metaId, picks[2], true);
  activeProfile("p2");
  assert.equal(readPlayerPrefs(metaId), null);
  rememberManualAudioChoice(metaId, picks[1], true);
  activeProfile("p1");
  assert.equal(readPlayerPrefs(metaId)?.audioTrack?.title, "Director Commentary");
  activeProfile("p2");
  assert.equal(readPlayerPrefs(metaId)?.audioTrack?.title, "English Stereo");
  activeProfile("p1");
});

test("audio memory follows a title across its TMDB and IMDb ids", () => {
  activeProfile("p1");
  rememberTmdbImdbPair("tmdb:tv:77", "tt0000077");
  rememberManualAudioChoice("tmdb:tv:77", picks[1], true);
  assert.equal(readPlayerPrefs("tt0000077")?.audioTrack?.title, "English Stereo");
  assert.equal(readPlayerPrefs("tt0000077")?.audioLang, "eng");

  // A pick made under the other id replaces the first entry instead of leaving a stale one.
  rememberManualAudioChoice("tt0000077", picks[2], true);
  assert.equal(readPlayerPrefs("tmdb:tv:77")?.audioTrack?.title, "Director Commentary");
  const audioStore = JSON.parse(values.get("harbor.player.audio.v1.p1") ?? "{}");
  assert.equal(audioStore["tmdb:tv:77"], undefined);
  assert.equal(audioStore["tt0000077"].audioTrack.title, "Director Commentary");

  // Clearing through either id clears the audio choice for both.
  clearRememberedAudioChoice("tmdb:tv:77");
  assert.equal(readPlayerPrefs("tt0000077")?.audioTrack, undefined);
  assert.equal(readPlayerPrefs("tt0000077")?.audioLang, undefined);
  assert.equal(readPlayerPrefs("tmdb:tv:77")?.audioTrack, undefined);
  assert.equal(readPlayerPrefs("tmdb:tv:77")?.audioLang, undefined);
  assert.ok((readPlayerPrefs("tt0000077")?.audioPreferenceResetAt ?? 0) > 0);
});

test("picking an untagged track clears the previous per-show language", () => {
  const metaId = "tt-audio-untagged";
  rememberManualAudioChoice(metaId, picks[0], true);
  assert.equal(readPlayerPrefs(metaId)?.audioLang, "eng");
  const untagged = audio("4", "Commentary", { lang: "und", title: undefined });
  rememberManualAudioChoice(metaId, untagged, true);
  assert.equal(readPlayerPrefs(metaId)?.audioLang, undefined);
  assert.equal(readPlayerPrefs(metaId)?.audioTrack?.title, undefined);
  rememberManualAudioChoice(metaId, picks[1], false);
  assert.equal(readPlayerPrefs(metaId)?.audioLang, "eng");
  rememberManualAudioChoice(metaId, untagged, false);
  assert.equal(readPlayerPrefs(metaId)?.audioLang, undefined);
  assert.equal(readPlayerPrefs(metaId)?.audioTrack, undefined);
});

test("initial native selection and the autoload selector use the same remembered track", () => {
  const metaId = "tt-audio-memory-on";
  const saved = playbackAudioChoice(picks[1]);
  writePlayerPrefs(metaId, { audioLang: "eng", audioTrack: saved });
  const localSrc = {
    ...(src as object),
    meta: { id: metaId, type: "series", name: "Fixture" },
  } as never;

  for (const enabled of [true, false]) {
    const currentSettings = settings(enabled);
    const prefs = readPlayerPrefs(metaId);
    const { audioLangs, allow } = trackPreferences(localSrc, currentSettings, prefs);
    const expected = chooseAudioTrack(picks, {
      audioLangs,
      allow,
      prefs,
      rememberAudioTrack: enabled,
    });
    const selected = initialTrackSelector(localSrc, currentSettings)(picks, []);
    assert.equal(selected.audioId, expected?.id);
    assert.equal(selected.audioId, enabled ? "2" : "1");
  }
});

test("an exact same-source choice stays ahead of an older per-show remembered track", () => {
  const metaId = "tt-audio-memory-resume";
  const saved = playbackAudioChoice(picks[1]);
  writePlayerPrefs(metaId, { audioLang: "eng", audioTrack: saved, audioTrackUpdatedAt: 1000 });
  const localSrc = {
    url: "https://example.test/audio-memory-resume.mkv",
    meta: { id: metaId, type: "series", name: "Fixture" },
    episode: { season: 1, episode: 2 },
  } as never;
  const sourceKey = playbackSourceKey(localSrc);
  const continuation = {
    sourceKey,
    actor: { profileId: "p", storageProfileId: "p", accountId: null },
    audioTrack: playbackAudioChoice(picks[0]) as PlaybackAudioChoice,
    playedAt: 2000,
  };
  const selected = initialTrackSelector(
    { ...(localSrc as object), continuation } as never,
    settings(true),
  )(picks, []);
  assert.equal(selected.audioId, "1");
});

test("a newer hand pick beats an older automatic session choice, and only hand picks bump its time", () => {
  const metaId = "tt-audio-timestamps";
  const memory = rememberedAudioChoice(picks[2]);
  writePlayerPrefs(metaId, {
    audioTrack: memory,
    audioTrackUpdatedAt: 5000,
    audioLang: "eng",
  });
  const prefs = readPlayerPrefs(metaId);
  const options = {
    audioLangs: ["English"],
    allow: (tracks: TrackInfo[]) => tracks,
    rememberedAudio: playbackAudioChoice(picks[0]),
    prefs,
    rememberAudioTrack: true,
  };
  assert.equal(chooseAudioTrack(picks, { ...options, rememberedAudioAt: 4000 })?.id, "3");
  assert.equal(chooseAudioTrack(picks, { ...options, rememberedAudioAt: 6000 })?.id, "1");

  // Speed and subtitle-delay writes touch updatedAt, never the audio pick time.
  writePlayerPrefs(metaId, { rate: 1.5, subDelaySec: 2 });
  assert.equal(readPlayerPrefs(metaId)?.audioTrackUpdatedAt, 5000);
  assert.equal(
    chooseAudioTrack(picks, { ...options, prefs: readPlayerPrefs(metaId), rememberedAudioAt: 4000 })
      ?.id,
    "3",
  );
});

test("a legacy session without a timestamp keeps the same-source choice ahead of dated memory", () => {
  const metaId = "tt-audio-legacy-order";
  writePlayerPrefs(metaId, {
    audioLang: "eng",
    audioTrack: rememberedAudioChoice(picks[2]),
    audioTrackUpdatedAt: 5000,
  });
  const selected = chooseAudioTrack(picks, {
    audioLangs: ["English"],
    allow: (tracks) => tracks,
    rememberedAudio: playbackAudioChoice(picks[1]),
    rememberedAudioAt: 0,
    prefs: readPlayerPrefs(metaId),
    rememberAudioTrack: true,
  });
  assert.equal(selected?.id, "2");
});

test("a newer manual pick keeps the Forget reset so old session audio cannot return later", () => {
  const metaId = "tt-audio-forget-durable";
  writePlayerPrefs(metaId, {
    audioLang: "jpn",
    audioTrack: playbackAudioChoice(audio("9", "Japanese", { lang: "jpn" })),
    audioPreferenceResetAt: 5000,
  });
  rememberManualAudioChoice(metaId, picks[2], true);
  const prefs = readPlayerPrefs(metaId);
  assert.equal(prefs?.audioPreferenceResetAt, 5000, "a new hand pick must not erase the reset");
  assert.equal(prefs?.audioTrack?.title, "Director Commentary");

  // The new manual track is absent from this episode; the pre-Forget session choice is older than the reset.
  const oldSession = playbackAudioChoice(picks[1]);
  const selected = chooseAudioTrack([picks[0], picks[1]], {
    audioLangs: ["English"],
    allow: (tracks) => tracks,
    rememberedAudio: oldSession,
    rememberedAudioAt: 1000,
    prefs,
    rememberAudioTrack: true,
  });
  assert.equal(selected?.id, "1");
});

test("forgetting the remembered track also invalidates older session audio choices", () => {
  const metaId = "tt-audio-forget";
  rememberManualAudioChoice(metaId, picks[2], true);
  clearRememberedAudioChoice(metaId);
  const prefs = readPlayerPrefs(metaId);
  assert.equal(prefs?.audioTrack, undefined);
  assert.equal(prefs?.audioLang, undefined);
  assert.ok((prefs?.audioPreferenceResetAt ?? 0) > 0);
  // Present in picks (commentary), so only the reset invalidates this old session choice.
  const remembered = playbackAudioChoice(picks[2]);
  const selected = chooseAudioTrack(picks, {
    audioLangs: ["English"],
    allow: (tracks) => tracks,
    rememberedAudio: remembered,
    rememberedAudioAt: 1000,
    prefs,
    rememberAudioTrack: true,
  });
  assert.equal(selected?.id, "1", "the old session choice does not come back after Forget");

  const localSrc = {
    url: "https://example.test/audio-memory-forget.mkv",
    meta: { id: metaId, type: "series", name: "Fixture" },
    episode: { season: 1, episode: 2 },
  } as never;
  const continuation = {
    sourceKey: playbackSourceKey(localSrc),
    actor: { profileId: "p", storageProfileId: "p", accountId: null },
    audioTrack: remembered,
    playedAt: 1000,
  };
  const reopened = initialTrackSelector(
    { ...(localSrc as object), continuation } as never,
    settings(true),
  )(picks, []);
  assert.equal(reopened.audioId, "1", "reopening the same episode after Forget uses usual audio");
});
