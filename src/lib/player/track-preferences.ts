import type { PlayerSrc } from "@/lib/view";
import type { Settings } from "@/lib/settings";
import type { PlayerSource, TrackInfo } from "./bridge";
import { readPlayerPrefs, type PerShowPrefs } from "@/lib/player-prefs";
import { isKnownLanguage, langScore, normalizeLang, pickBestTrack } from "@/lib/subtitles/language";
import {
  isAutoSelectableSubtitleTrack,
  pickDesiredSubtitleTrack,
} from "@/lib/subtitles/track-selection";
import {
  readRememberedSub,
  rememberedSubAppliesToStream,
  subtitleMediaKey,
  type RememberedSub,
} from "@/lib/subtitles/subtitle-memory";
import { playbackSourceKey, readActualPlaybackFor } from "@/lib/playback-history";
import {
  selectPlaybackAudio,
  selectRememberedAudio,
  type PlaybackAudioChoice,
} from "./audio-choice";
import { expandOriginalAudioLang } from "./audio-language";

function blockWords(s: Settings): string[] {
  return (s.trackBlockWords ?? []).map((w) => w.trim().toLowerCase()).filter(Boolean);
}

function trackMatchesWords(t: { title?: string; label?: string }, words: string[]): boolean {
  const hay = `${t.title ?? ""} ${t.label ?? ""}`.toLowerCase();
  return words.some((w) => hay.includes(w));
}

function isForcedTrack(t: { title?: string; label?: string }): boolean {
  return /\bforced\b/i.test(`${t.title ?? ""} ${t.label ?? ""}`);
}

export function subsOffFor(prefs: PerShowPrefs | null, s: Settings): boolean {
  if (prefs?.subsOff != null) return prefs.subsOff;
  if (s.subtitlesOffByDefault) return true;
  if (prefs?.subLang) return false;
  return false;
}

export function resolveLangPreference(
  primary: string[] | undefined,
  fallback: string[] | undefined,
): string[] {
  if (primary && primary.length > 0) return primary;
  if (fallback && fallback.length > 0) return fallback;
  return ["English"];
}

export function isJapanese(lang: string): boolean {
  const l = lang.trim().toLowerCase();
  return l === "ja" || l === "jpn" || l === "jp" || l === "japanese";
}

export function trackPreferences(src: PlayerSrc, settings: Settings, prefs: PerShowPrefs | null) {
  const isAnime =
    !!src.meta.id?.startsWith("kitsu:") ||
    !!src.meta.id?.startsWith("mal:") ||
    (src.meta.genres ?? []).some((g) => g.toLowerCase() === "anime");
  const stripJaForNonAnime = (langs: string[]) => {
    if (isAnime) return langs;
    const kept = langs.filter((l) => !isJapanese(l));
    return kept.length > 0 ? kept : langs;
  };
  const resolvedAudio = stripJaForNonAnime(
    resolveLangPreference(settings.preferredAudioLangs, settings.preferredLanguages),
  );
  const expandedAudio = expandOriginalAudioLang(resolvedAudio, src.meta.originalLanguage, isAnime);
  // An unknown original language must not leave the list empty; the locale preference is
  // still a better answer than picking whichever track the release happens to list first.
  const baseAudio =
    expandedAudio.length > 0
      ? expandedAudio
      : stripJaForNonAnime(resolveLangPreference(undefined, settings.preferredLanguages));
  const baseSub = stripJaForNonAnime(
    resolveLangPreference(settings.preferredSubLangs, settings.preferredLanguages),
  );
  const audioLangs = prefs?.audioLang
    ? [prefs.audioLang, ...baseAudio.filter((l) => l !== prefs.audioLang)]
    : baseAudio;
  const subLangs = prefs?.subLang
    ? [prefs.subLang, ...baseSub.filter((l) => l !== prefs.subLang)]
    : baseSub;

  const allow = <T extends { title?: string; label?: string }>(tracks: T[]): T[] => {
    const words = blockWords(settings);
    if (words.length === 0) return tracks;
    const kept = tracks.filter((t) => !trackMatchesWords(t, words));
    return kept.length > 0 ? kept : tracks;
  };
  return { audioLangs, subLangs, allow };
}

export function pickRememberedEmbedded(
  tracks: TrackInfo[],
  remembered: RememberedSub,
): TrackInfo | undefined {
  const sameLang = (a?: string, b?: string) => normalizeLang(a ?? "") === normalizeLang(b ?? "");
  return (
    (remembered.trackId
      ? tracks.find(
          (t) => !t.external && t.id === remembered.trackId && sameLang(t.lang, remembered.lang),
        )
      : undefined) ??
    tracks.find(
      (t) =>
        !t.external &&
        sameLang(t.lang, remembered.lang) &&
        (!remembered.title || t.title === remembered.title),
    ) ??
    tracks.find((t) => !t.external && sameLang(t.lang, remembered.lang))
  );
}

export function pickAutomaticSubtitle(
  tracks: TrackInfo[],
  audio: TrackInfo | null,
  langs: string[],
  settings: Settings,
  allow: (tracks: TrackInfo[]) => TrackInfo[],
) {
  const nativeAudio =
    settings.forcedSubsWhenNativeAudio && audio != null && langScore(audio.lang ?? "", langs) >= 0;
  return nativeAudio
    ? (tracks
        .filter((t) => isForcedTrack(t) && isAutoSelectableSubtitleTrack(t))
        .sort((a, b) => langScore(b.lang ?? "", langs) - langScore(a.lang ?? "", langs))[0] ?? null)
    : pickDesiredSubtitleTrack(allow(tracks), langs, settings.preferEmbeddedSubs);
}

export function pickPreferredAudio(tracks: TrackInfo[], languages: string[]) {
  return pickBestTrack(tracks, languages, (track) => {
    const tag = normalizeLang(track.lang);
    if (tag && tag !== "und") return tag;
    const prefix = track.title?.split(/[:|]|\s+-\s+/, 1)[0].trim();
    if (!prefix) return "";
    for (const candidate of [prefix, prefix.replace(/\s*\([^()]*\)$/, "").trim()]) {
      if (isKnownLanguage(candidate)) return normalizeLang(candidate);
    }
    return "";
  });
}

export type ResolvedAudioTrack = {
  track: TrackInfo | null;
  source: "remembered" | "memory" | "language";
};

export function resolveAudioTrack(
  tracks: TrackInfo[],
  options: {
    audioLangs: string[];
    allow: (tracks: TrackInfo[]) => TrackInfo[];
    rememberedAudio?: PlaybackAudioChoice | null;
    rememberedAudioAt?: number;
    prefs?: PerShowPrefs | null;
    rememberAudioTrack?: boolean;
  },
): ResolvedAudioTrack {
  const { audioLangs, allow, rememberedAudio, rememberedAudioAt, prefs, rememberAudioTrack } =
    options;
  // Forget / turning the setting off records a reset that invalidates older
  // automatic session choices; a newer hand pick or a newer segment still counts.
  const resetAt = prefs?.audioPreferenceResetAt ?? 0;
  const memory = rememberAudioTrack ? prefs?.audioTrack : undefined;
  const memoryAt = prefs?.audioTrackUpdatedAt ?? 0;
  const rememberedAt = rememberedAudioAt ?? 0;
  const memoryValid = !!memory && memoryAt >= resetAt;
  const rememberedValid = !!rememberedAudio && rememberedAt >= resetAt;
  const order: Array<"remembered" | "memory"> = [];
  if (memoryValid && rememberedValid) {
    // Unknown timestamps keep the legacy order (same-source first). A hand pick
    // only beats the session when both times are known and the hand pick is newer.
    if (memoryAt > 0 && rememberedAt > 0 && memoryAt > rememberedAt)
      order.push("memory", "remembered");
    else order.push("remembered", "memory");
  } else if (memoryValid) order.push("memory");
  else if (rememberedValid) order.push("remembered");
  for (const candidate of order) {
    if (candidate === "memory") {
      const match = selectRememberedAudio(tracks, memory, allow);
      if (match) return { track: match, source: "memory" };
    } else {
      const match = selectPlaybackAudio(tracks, rememberedAudio ?? undefined);
      if (match) return { track: match, source: "remembered" };
    }
  }
  return { track: pickPreferredAudio(allow(tracks), audioLangs), source: "language" };
}

export function chooseAudioTrack(
  tracks: TrackInfo[],
  options: Parameters<typeof resolveAudioTrack>[1],
): TrackInfo | null {
  return resolveAudioTrack(tracks, options).track;
}

export function initialTrackSelector(
  src: PlayerSrc,
  settings: Settings,
): NonNullable<PlayerSource["selectInitialTracks"]> {
  return (audio, subtitles) => {
    const prefs = readPlayerPrefs(src.meta.id);
    const { audioLangs, subLangs, allow } = trackPreferences(src, settings, prefs);
    const sourceKey = playbackSourceKey(src);
    const sameSourceContinuation =
      src.continuation?.sourceKey === sourceKey ? src.continuation : null;
    const actual = sameSourceContinuation ? null : readActualPlaybackFor(src);
    const rememberedAudio = sameSourceContinuation
      ? sameSourceContinuation.audioTrack
      : actual?.audioTrack;
    const rememberedAudioAt = sameSourceContinuation
      ? (sameSourceContinuation.playedAt ?? 0)
      : (actual?.playedAt ?? 0);
    const selectedAudio = chooseAudioTrack(audio, {
      audioLangs,
      allow,
      rememberedAudio,
      rememberedAudioAt,
      prefs,
      rememberAudioTrack: settings.rememberAudioTrack,
    });
    const choice: ReturnType<NonNullable<PlayerSource["selectInitialTracks"]>> = {
      audioId: selectedAudio?.id,
    };
    const remembered = readRememberedSub(
      subtitleMediaKey(src.meta.id, src.episode?.season, src.episode?.episode),
    );
    if (src.subtitlePreselect?.off || subsOffFor(prefs, settings)) choice.subtitleId = null;
    else if (src.subtitlePreselect) choice.subtitleId = null;
    else if (remembered && rememberedSubAppliesToStream(remembered, src.streamRef)) {
      choice.subtitleId =
        remembered.off || remembered.source
          ? null
          : pickRememberedEmbedded(subtitles, remembered)?.id;
    } else {
      choice.subtitleId =
        pickAutomaticSubtitle(subtitles, selectedAudio ?? null, subLangs, settings, allow)?.id ??
        null;
    }
    return choice;
  };
}
