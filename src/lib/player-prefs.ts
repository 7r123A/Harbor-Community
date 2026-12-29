import { tmdbFromImdbCached, tmdbImdbCached } from "@/lib/providers/tmdb/tmdb-imdb-resolve";
import type { TrackInfo } from "./player/bridge";
import {
  playbackAudioChoice,
  rememberedAudioChoice,
  type PlaybackAudioChoice,
} from "./player/audio-choice";
import { normalizeLang } from "./subtitles/language";
import { activeScopedProfileId } from "@/lib/active-profile-id";

const STORAGE_KEY = "harbor.player.prefs.v1";
const AUDIO_STORAGE_PREFIX = "harbor.player.audio.v1.";
const MAX_ENTRIES = 200;

export type PerShowPrefs = {
  rate?: number;
  subDelaySec?: number;
  subDelayTrackKind?: "embedded" | "external";
  audioLang?: string;
  audioTrack?: PlaybackAudioChoice;
  audioTrackUpdatedAt?: number;
  audioPreferenceResetAt?: number;
  subLang?: string;
  subsOff?: boolean;
  updatedAt: number;
};

type Store = Record<string, PerShowPrefs>;
type AudioPrefs = Pick<
  PerShowPrefs,
  "audioLang" | "audioTrack" | "audioTrackUpdatedAt" | "audioPreferenceResetAt"
> & { updatedAt?: number };
type AudioStore = Record<string, AudioPrefs>;

let cache: Store | null = null;
let audioCache: { key: string; store: AudioStore } | null = null;

const AUDIO_KEYS = [
  "audioLang",
  "audioTrack",
  "audioTrackUpdatedAt",
  "audioPreferenceResetAt",
] as const;

// During playback, an Auto sync shift is composed on top of the viewer's
// manual baseline. Do not accidentally persist that composite as the baseline,
// or reopening the episode would add the saved Auto sync shift twice.
let subDelayMapper: ((metaId: string, sec: number) => number) | null = null;
let subDelayTrackKindResolver: ((metaId: string) => "embedded" | "external" | null) | null = null;
export function registerPlayerSubDelayTrackKindResolver(
  resolver: (metaId: string) => "embedded" | "external" | null,
): () => void {
  const previous = subDelayTrackKindResolver;
  subDelayTrackKindResolver = resolver;
  return () => {
    if (subDelayTrackKindResolver === resolver) subDelayTrackKindResolver = previous;
  };
}
export function registerPlayerSubDelayMapper(
  mapper: (metaId: string, sec: number) => number,
): () => void {
  const previous = subDelayMapper;
  subDelayMapper = mapper;
  return () => {
    if (subDelayMapper === mapper) subDelayMapper = previous;
  };
}

function loadStore(): Store {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    cache = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Store) : {};
  } catch {
    cache = {};
  }
  return cache;
}

function persistStore(): boolean {
  if (!cache) return false;
  const entries = Object.entries(cache);
  if (entries.length > MAX_ENTRIES) {
    entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    cache = Object.fromEntries(entries.slice(0, MAX_ENTRIES));
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cache));
    return true;
  } catch {
    return false;
  }
}

/** Each cache may know a pair the other one does not, so both are asked in both directions. */
function sameTitle(a: string, b: string): boolean {
  return (
    a === b ||
    tmdbImdbCached(a) === b ||
    tmdbImdbCached(b) === a ||
    tmdbFromImdbCached(a) === b ||
    tmdbFromImdbCached(b) === a
  );
}

/** The saved ids of this title, oldest first: it can open under its TMDB or its IMDb id. */
function savedIds<T extends { updatedAt?: number }>(
  store: Record<string, T>,
  metaId: string,
): string[] {
  return Object.keys(store)
    .filter((id) => sameTitle(id, metaId))
    .sort((a, b) => (store[a].updatedAt ?? 0) - (store[b].updatedAt ?? 0));
}

function audioEntryOwnedByAnotherProfile(metaId: string, currentKey: string): boolean {
  if (typeof localStorage.length !== "number" || typeof localStorage.key !== "function") {
    return false;
  }
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (!key || key === currentKey || !key.startsWith(AUDIO_STORAGE_PREFIX)) continue;
    try {
      const raw = localStorage.getItem(key);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && metaId in parsed) {
        return true;
      }
    } catch {
      /* ignore one unreadable profile store and keep scanning the rest */
    }
  }
  return false;
}

function audioStoreKeyFor(profileId: string): string {
  return `${AUDIO_STORAGE_PREFIX}${encodeURIComponent(profileId)}`;
}

function audioStoreKey(): string {
  return audioStoreKeyFor(activeScopedProfileId());
}

function persistAudioStore(): boolean {
  if (!audioCache) return false;
  const entries = Object.entries(audioCache.store);
  let next = audioCache.store;
  if (entries.length > MAX_ENTRIES) {
    entries.sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0));
    next = Object.fromEntries(entries.slice(0, MAX_ENTRIES));
  }
  try {
    localStorage.setItem(audioCache.key, JSON.stringify(next));
    audioCache.store = next;
    return true;
  } catch {
    return false;
  }
}

/** Audio choices follow the profile; older shared prefs migrate once to the active profile. */
function loadAudioStore(): AudioStore {
  const key = audioStoreKey();
  if (audioCache?.key === key) return audioCache.store;
  let store: AudioStore = {};
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      store = parsed as AudioStore;
  } catch {
    store = {};
  }
  const baseKeys = new Set(Object.keys(store));
  const legacyEntries: PerShowPrefs[] = [];
  try {
    const legacy = loadStore();
    for (const [metaId, entry] of Object.entries(legacy)) {
      if (!entry || typeof entry !== "object") continue;
      const hasAudio = AUDIO_KEYS.some((audioKey) => entry[audioKey] !== undefined);
      if (!hasAudio) continue;
      if (!(metaId in store) && !audioEntryOwnedByAnotherProfile(metaId, key)) {
        const audio: AudioPrefs = {};
        for (const audioKey of AUDIO_KEYS) {
          const value = entry[audioKey];
          if (value !== undefined) (audio as Record<string, unknown>)[audioKey] = value;
        }
        audio.updatedAt = entry.updatedAt;
        store[metaId] = audio;
      }
      legacyEntries.push(entry);
    }
  } catch {
    /* keep the fresh profile store */
  }
  audioCache = { key, store };
  if (legacyEntries.length > 0) {
    // Clear legacy audio fields only after the profile copy is durably stored.
    // Entries already owned by another profile are stale legacy copies: they are
    // dropped without being copied again, even if shared-store cleanup fails.
    const saved = persistAudioStore();
    if (saved) {
      for (const entry of legacyEntries) {
        for (const audioKey of AUDIO_KEYS) delete entry[audioKey];
      }
      // If this write fails, the ownership scan above still prevents another
      // profile from copying the same legacy entries again.
      persistStore();
    } else {
      for (const metaId of Object.keys(store)) {
        if (!baseKeys.has(metaId)) delete store[metaId];
      }
    }
  }
  return audioCache.store;
}

function mergePrefs(
  global: Partial<PerShowPrefs> | undefined,
  audio: AudioPrefs | undefined,
): PerShowPrefs | null {
  if (!global && !audio) return null;
  const shared: Partial<PerShowPrefs> = {};
  if (global) {
    for (const [key, value] of Object.entries(global)) {
      if (!(AUDIO_KEYS as readonly string[]).includes(key)) {
        (shared as Record<string, unknown>)[key] = value;
      }
    }
  }
  const merged: PerShowPrefs = {
    ...(shared as PerShowPrefs),
    updatedAt: Math.max(global?.updatedAt ?? 0, audio?.updatedAt ?? 0),
  };
  // Once a profile owns an audio record (including a reset), shared legacy audio
  // fields do not leak in. Audio memory is profile-scoped; shared legacy fields
  // are never a permanent fallback for a different profile.
  if (audio) {
    merged.audioLang = audio.audioLang;
    merged.audioTrack = audio.audioTrack;
    merged.audioTrackUpdatedAt = audio.audioTrackUpdatedAt;
    merged.audioPreferenceResetAt = audio.audioPreferenceResetAt;
  }
  return merged;
}

function mergedGlobalPrefs(store: Store, metaId: string): Partial<PerShowPrefs> | undefined {
  const ids = savedIds(store, metaId);
  return ids.length ? Object.assign({}, ...ids.map((id) => store[id])) : undefined;
}

function mergedAudioPrefs(store: AudioStore, metaId: string): AudioPrefs | undefined {
  const ids = savedIds(store, metaId);
  return ids.length ? Object.assign({}, ...ids.map((id) => store[id])) : undefined;
}

export function readPlayerPrefs(metaId: string): PerShowPrefs | null {
  if (!metaId) return null;
  const global = mergedGlobalPrefs(loadStore(), metaId);
  const audio = mergedAudioPrefs(loadAudioStore(), metaId);
  return mergePrefs(global, audio);
}

export function writePlayerPrefs(metaId: string, patch: Partial<PerShowPrefs>): void {
  if (!metaId) return;
  const globalPatch: Partial<PerShowPrefs> = {};
  const audioPatch: AudioPrefs = {};
  let hasAudio = false;
  for (const [key, value] of Object.entries(patch)) {
    if ((AUDIO_KEYS as readonly string[]).includes(key)) {
      (audioPatch as Record<string, unknown>)[key] = value;
      hasAudio = true;
    } else {
      (globalPatch as Record<string, unknown>)[key] = value;
    }
  }
  if (Object.keys(globalPatch).length > 0) {
    const store = loadStore();
    const merged = mergedGlobalPrefs(store, metaId) ?? { updatedAt: 0 };
    const prev: Partial<PerShowPrefs> = {};
    for (const [key, value] of Object.entries(merged)) {
      if (!(AUDIO_KEYS as readonly string[]).includes(key)) {
        (prev as Record<string, unknown>)[key] = value;
      }
    }
    const mapped =
      typeof globalPatch.subDelaySec === "number" && subDelayMapper
        ? { ...globalPatch, subDelaySec: subDelayMapper(metaId, globalPatch.subDelaySec) }
        : globalPatch;
    const trackKind =
      typeof globalPatch.subDelaySec === "number" ? subDelayTrackKindResolver?.(metaId) : null;
    for (const id of savedIds(store, metaId)) delete store[id];
    store[metaId] = {
      ...prev,
      ...mapped,
      ...(trackKind ? { subDelayTrackKind: trackKind } : {}),
      updatedAt: Date.now(),
    };
    persistStore();
  }
  if (hasAudio) {
    const store = loadAudioStore();
    const prev = mergedAudioPrefs(store, metaId) ?? {};
    const next: AudioPrefs = { ...prev, ...audioPatch, updatedAt: Date.now() };
    for (const key of AUDIO_KEYS) {
      if (next[key] === undefined) delete next[key];
    }
    for (const id of savedIds(store, metaId)) delete store[id];
    if (!Object.keys(next).every((key) => key === "updatedAt")) store[metaId] = next;
    persistAudioStore();
  }
}

type AudioMemoryChange = "manual" | "forget" | "clear";

function notifyAudioMemoryChanged(metaId: string, reason: AudioMemoryChange): void {
  if (typeof window === "undefined") return;
  // Use the window's own constructor so jsdom tests and browsers both accept the event.
  const CustomEventCtor =
    typeof window.CustomEvent === "function"
      ? window.CustomEvent
      : typeof CustomEvent === "function"
        ? CustomEvent
        : null;
  if (!CustomEventCtor) return;
  window.dispatchEvent(
    new CustomEventCtor("harbor:audio-memory-changed", { detail: { metaId, reason } }),
  );
}

/**
 * Remembers a hand-picked audio track for later plays of the same title.
 * Language and track are one choice: an untagged pick clears the old language,
 * and turning the setting off clears the stored exact track.
 */
export function rememberManualAudioChoice(
  metaId: string,
  track: TrackInfo,
  rememberTrack: boolean,
): void {
  const lang = normalizeLang(track.lang);
  const hasLang = !!lang && lang !== "und";
  const now = Date.now();
  const patch: Partial<PerShowPrefs> = {
    audioLang: hasLang ? track.lang : undefined,
  };
  if (rememberTrack) {
    patch.audioTrack = rememberedAudioChoice(track);
    patch.audioTrackUpdatedAt = now;
  } else {
    patch.audioTrack = undefined;
    patch.audioTrackUpdatedAt = undefined;
    patch.audioPreferenceResetAt = now;
  }
  writePlayerPrefs(metaId, patch);
  notifyAudioMemoryChanged(metaId, "manual");
}

/**
 * Turning "Remember the audio track I pick" off invalidates exact-track memory
 * for every show in the active profile, preserving remembered languages and
 * resetting older same-source session choices. Re-enabling starts clean.
 */
export function forgetRememberedAudioTracks(profileId?: string): void {
  const key = profileId ? audioStoreKeyFor(profileId) : audioStoreKey();
  const active = key === audioStoreKey();
  let store: AudioStore;
  if (active) {
    store = loadAudioStore();
  } else {
    try {
      const raw = localStorage.getItem(key);
      const parsed = raw ? JSON.parse(raw) : null;
      store =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as AudioStore)
          : {};
    } catch {
      return;
    }
  }
  const now = Date.now();
  const changed: string[] = [];
  for (const [metaId, entry] of Object.entries(store)) {
    if (!entry || typeof entry !== "object") continue;
    if (entry.audioTrack === undefined && entry.audioTrackUpdatedAt === undefined) continue;
    delete entry.audioTrack;
    delete entry.audioTrackUpdatedAt;
    entry.audioPreferenceResetAt = now;
    entry.updatedAt = now;
    changed.push(metaId);
  }
  if (changed.length === 0) return;
  if (active) {
    persistAudioStore();
    for (const metaId of changed) notifyAudioMemoryChanged(metaId, "forget");
    return;
  }
  try {
    localStorage.setItem(key, JSON.stringify(store));
  } catch {
    /* ignore storage failure for a profile that is not open */
  }
}

/** Forgets the remembered track/language for this show and invalidates older session audio choices. */
export function clearRememberedAudioChoice(metaId: string): void {
  if (!metaId) return;
  writePlayerPrefs(metaId, {
    audioLang: undefined,
    audioTrack: undefined,
    audioTrackUpdatedAt: undefined,
    audioPreferenceResetAt: Date.now(),
  });
  notifyAudioMemoryChanged(metaId, "forget");
}

export function clearPlayerPrefs(metaId: string): void {
  if (!metaId) return;
  const store = loadStore();
  for (const id of savedIds(store, metaId)) delete store[id];
  persistStore();
  const audioStore = loadAudioStore();
  const audioIds = savedIds(audioStore, metaId);
  if (audioIds.length > 0) {
    for (const id of audioIds) delete audioStore[id];
    persistAudioStore();
  }
  notifyAudioMemoryChanged(metaId, "clear");
}

// Keep the explicit helper referenced for callers that only need a display choice.
export { playbackAudioChoice };
