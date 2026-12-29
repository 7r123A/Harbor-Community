import type { TrackInfo } from "./bridge";
import { isKnownLanguage, languageName, normalizeLang } from "@/lib/subtitles/language";

export type PlaybackAudioChoice = Pick<
  TrackInfo,
  "id" | "lang" | "title" | "codec" | "codecTag" | "channels" | "channelCount"
>;

export function playbackAudioChoice(track: TrackInfo): PlaybackAudioChoice {
  return {
    id: track.id,
    lang: track.lang,
    title: track.title ?? track.label,
    codec: track.codec,
    ...(track.codecTag ? { codecTag: track.codecTag } : {}),
    channels: track.channels,
    channelCount: track.channelCount,
  };
}

/** Per-show memory stores the real track title only, never mpv's composed label. */
export function rememberedAudioChoice(track: TrackInfo): PlaybackAudioChoice {
  return { ...playbackAudioChoice(track), title: track.title };
}

const normalize = (value?: string) => (value ?? "").trim().toLowerCase();
const normalizeText = (value?: string) => normalize(value).replace(/\s+/g, " ");
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type AudioShape = {
  codec?: string;
  codecTag?: string;
  channels?: string;
  channelCount?: number;
};

/**
 * Canonical short audio codec. mpv's `codec` becomes a long description once a
 * decoder starts (ATSC A/52A (AC-3), DCA (DTS Coherent Acoustics)), so matching
 * reads the raw short `codecTag` when present and maps legacy descriptions.
 */
export function audioCodecKey(input: { codec?: string; codecTag?: string }): string {
  const rawTag = normalize(input.codecTag);
  if (rawTag) {
    const tag = rawTag.replace(/[^a-z0-9+]/g, "");
    if (tag === "dd+" || tag === "ddp") return "eac3";
    if (tag === "dd") return "ac3";
    if (tag === "dca" || tag.startsWith("dts")) return "dts";
    if (tag.startsWith("eac3")) return "eac3";
    if (tag.startsWith("ac3")) return "ac3";
    if (tag.startsWith("pcm")) return "pcm";
    if (tag.startsWith("mp3")) return "mp3";
    return tag.replace(/[^a-z0-9]/g, "");
  }
  const raw = normalize(input.codec);
  if (!raw) return "";
  if (
    /\be-?ac-?3\b/.test(raw) ||
    /a\/52b/.test(raw) ||
    /dolby digital plus/.test(raw) ||
    /\bdd\+/.test(raw) ||
    /\bddp\b/.test(raw)
  )
    return "eac3";
  if (
    /\bac-?3\b/.test(raw) ||
    /a\/52a/.test(raw) ||
    /dolby digital\b/.test(raw) ||
    /\bdd\b/.test(raw)
  )
    return "ac3";
  if (/\bdts\b/.test(raw) || /\bdca\b/.test(raw) || /coherent acoustics/.test(raw)) return "dts";
  if (/\baac\b/.test(raw) || raw.startsWith("aac")) return "aac";
  if (/^pcm\b/.test(raw) || /^lpcm\b/.test(raw)) return "pcm";
  if (/\bopus\b/.test(raw)) return "opus";
  if (/\bflac\b/.test(raw)) return "flac";
  if (/\bmp3\b/.test(raw) || /mpeg audio/.test(raw)) return "mp3";
  if (/\btruehd\b/.test(raw)) return "truehd";
  return raw.replace(/\s*\([^)]*\)/g, "").replace(/[^a-z0-9]/g, "");
}

function channelsMatch(track: AudioShape, saved: AudioShape): boolean {
  if (track.channelCount !== saved.channelCount) return false;
  const current = normalize(track.channels);
  const previous = normalize(saved.channels);
  if (current === previous) return true;
  // An unselected mpv decoder can expose unknown2 (or nothing, in a converted
  // stream) until selection resolves the channels. The count decides when both
  // sides have one; distinct known layouts still differ.
  const count = saved.channelCount;
  if (count == null || !Number.isInteger(count) || count <= 0) return false;
  const unresolved = (value: string) =>
    !value || value === "unknown" || value === `unknown${count}`;
  return unresolved(current) || unresolved(previous);
}

function sameAudioShape(track: AudioShape, saved: AudioShape): boolean {
  const savedCodec = audioCodecKey(saved);
  const savedHasChannels = saved.channelCount != null || !!normalize(saved.channels);
  if (!savedCodec && !savedHasChannels) return false;
  if (savedCodec) {
    const trackCodec = audioCodecKey(track);
    if (!trackCodec || trackCodec !== savedCodec) return false;
  }
  if (saved.channelCount != null) {
    // Once decoded the layout changes from unknownN to stereo/5.1; the count is stable.
    if (track.channelCount !== saved.channelCount) return false;
  } else if (savedHasChannels) {
    const savedChannels = normalize(saved.channels);
    const trackChannels = normalize(track.channels);
    if (!savedChannels || trackChannels !== savedChannels) return false;
  }
  return true;
}

function isPlaybackAudioChoice(value: unknown): value is PlaybackAudioChoice {
  if (!value || typeof value !== "object") return false;
  const saved = value as Record<string, unknown>;
  return (
    ["id", "lang", "title", "codec", "codecTag", "channels"].every(
      (key) => saved[key] === undefined || typeof saved[key] === "string",
    ) &&
    (saved.channelCount === undefined ||
      (typeof saved.channelCount === "number" && Number.isFinite(saved.channelCount)))
  );
}

/** Matches the exact track of the same source: semantic details with the mpv id only as a tie-break. */
export function selectPlaybackAudio(
  tracks: TrackInfo[],
  saved?: PlaybackAudioChoice,
): TrackInfo | null {
  if (!isPlaybackAudioChoice(saved)) return null;
  const untaggedSaved = !normalize(saved.lang) || normalize(saved.lang) === "und";
  // Untagged tracks are only identified by an explicit, unique distinctive
  // title. Never use codec shape, mpv's numeric id or its generated label.
  if (untaggedSaved) {
    const distinctive = distinctiveAudioTitle(saved.title, "");
    const named = tracks.filter((track) => {
      const trackLang = normalizeLang(track.lang);
      if (trackLang && trackLang !== "und") return false;
      return !!distinctive && distinctiveAudioTitle(track.title, "") === distinctive;
    });
    if (named.length === 1) return named[0];
    // Same-source restoration keeps the legacy unique explicit release title
    // ("English : DTS-HD Master Audio 5.1") even when its words are all format
    // descriptors. Composed mpv labels stay generic.
    const rawTitle = normalize(saved.title);
    const hasRealTitle =
      !!rawTitle &&
      !isComposedAudioLabel(saved.title) &&
      !/^audio\s+\d+$/i.test((saved.title ?? "").trim());
    if (hasRealTitle) {
      const titleAndShape = tracks.filter((track) => {
        const trackLang = normalizeLang(track.lang);
        if (trackLang && trackLang !== "und") return false;
        return (
          normalize(track.title ?? track.label) === rawTitle &&
          audioCodecKey(track) === audioCodecKey(saved) &&
          channelsMatch(track, saved)
        );
      });
      if (titleAndShape.length === 1) return titleAndShape[0];
    }
    const explicit = !!rawTitle && !isComposedAudioLabel(saved.title) && /[:|]/.test(rawTitle);
    if (!explicit) return null;
    const exact = tracks.filter((track) => {
      const trackLang = normalizeLang(track.lang);
      if (trackLang && trackLang !== "und") return false;
      return normalize(track.title) === rawTitle;
    });
    return exact.length === 1 ? exact[0] : null;
  }
  // A composed display label ("eng · AAC · unknown2") changes when the decoder
  // warms up. It says nothing about a real title, so identify such tracks by
  // language, codec and channel shape instead of the label text.
  const savedLabelOnly = isComposedAudioLabel(saved.title);
  const savedBase = savedLabelOnly ? composedAudioLabelBase(saved.title) : "";
  const matches = tracks.filter(
    (track) =>
      normalize(track.lang) === normalize(saved.lang) &&
      (savedLabelOnly
        ? !normalize(track.title) &&
          !!savedBase &&
          normalize(composedAudioLabelBase(track.label)) === normalize(savedBase)
        : normalize(track.title ?? track.label) === normalize(saved.title)) &&
      audioCodecKey(track) === audioCodecKey(saved) &&
      channelsMatch(track, saved),
  );
  if (matches.length === 1) return matches[0];
  // A composed label for an untitled track must not fall back to mpv's numeric
  // id: two untitled tracks of the same shape are indistinguishable.
  if (savedLabelOnly) return null;
  return matches.find((track) => track.id === saved.id) ?? null;
}

const FORMAT_TAG_RE =
  /^(?:(?:aac|ac-?3|e-?ac-?3|atsc\s+a\/52[ab]?|dts(?:\s*:\s*x|-hd(?:\s+(?:ma|hr|hra))?)?|dca|dolby(?:\s+(?:digital(?:\s+plus)?|atmos|truehd))?|digital(?:\s+plus)?|plus|opus|vorbis|wma|alac|flac|mp3|truehd|pcm|lpcm|master)(?:\s*\([^)]*\))?|audio|surround|stereo|mono|unknown\d+|[1-9](?:\.[0-9])+(?:\([a-z]+\))?|[1-9]|forced|sdh|external|default)$/i;

/** mpv's label for a track without a real title: "<lang|audio N> · <codec> · <channels>". */
function isComposedAudioLabel(title?: string): boolean {
  const raw = (title ?? "").trim();
  const separator = " · ";
  if (!raw.includes(separator)) return false;
  const [base, ...tags] = raw.split(separator);
  if (!base || tags.length === 0) return false;
  const allFormat = tags.every((tag) => FORMAT_TAG_RE.test(tag.trim()));
  const baseTrim = base.trim();
  return (
    allFormat &&
    (/^audio\s+\d+$/i.test(baseTrim) || isKnownLanguage(baseTrim) || /^[a-z]{2,3}$/i.test(baseTrim))
  );
}

/** Base part ("eng", "audio 2", "und") of mpv's composed label for an untitled track. */
function composedAudioLabelBase(title?: string): string {
  if (!isComposedAudioLabel(title)) return "";
  return (title ?? "").trim().split(" · ")[0].trim();
}

/** Older builds stored mpv's composed label ("eng · AAC · stereo") as the title. */
function legacyLabelBase(title: string): string {
  const separator = " · ";
  if (!title.includes(separator)) return title;
  const [base, ...tags] = title.split(separator);
  if (!base || tags.length === 0) return title;
  const allFormat = tags.every((tag) => FORMAT_TAG_RE.test(tag.trim()));
  const looksLikeComposedBase =
    /^audio\s+\d+$/i.test(base.trim()) ||
    isKnownLanguage(base.trim()) ||
    /^[a-z]{2,3}$/i.test(base.trim()) ||
    tags.some((tag) => /aac|ac-?3|dts|dca|atsc|dolby|opus|flac|mp3|truehd/i.test(tag));
  return allFormat && looksLikeComposedBase ? base : title;
}

const GENERIC_AUDIO_WORDS = new Set([
  "audio",
  "track",
  "stream",
  "original",
  "default",
  "main",
  "mix",
  "stereo",
  "surround",
  "side",
  "mono",
  "dual",
  "multi",
  "channel",
  "channels",
  "ch",
  "chs",
  "dolby",
  "digital",
  "plus",
  "atmos",
  "truehd",
  "master",
  "hd",
  "sd",
  "dca",
  "dts",
  "ac3",
  "eac3",
  "aac",
  "dd",
  "dd+",
  "ddp",
  "opus",
  "vorbis",
  "wma",
  "alac",
  "flac",
  "mp3",
  "pcm",
  "lpcm",
  "codec",
  "advanced",
  "coding",
  "coherent",
  "acoustics",
]);

const REGION_WORDS = new Set([
  "us",
  "uk",
  "gb",
  "au",
  "ca",
  "nz",
  "ie",
  "za",
  "br",
  "mx",
  "ar",
  "co",
  "cl",
  "pe",
  "ve",
  "ec",
  "uy",
  "py",
  "bo",
  "cr",
  "do",
  "gt",
  "hn",
  "ni",
  "pa",
  "pr",
  "sv",
  "419",
  "latam",
  "latin",
  "america",
  "spain",
  "españa",
  "mexico",
  "méxico",
  "brasil",
  "brazil",
  "portugal",
  "latinoamerica",
  "latinoamérica",
]);

const namedRegionToken = (token: string) =>
  REGION_WORDS.has(token.normalize("NFD").replace(/\p{M}+/gu, ""));

/**
 * Named regions ("Spain", "Latin America", "Brazil") identify a regional dub
 * even in plain titles. Short codes ("US", "UK") stay format qualifiers so
 * generic labels still fall back to the audio shape.
 */
const MEANINGFUL_REGION_WORDS = new Set([
  "latam",
  "latin",
  "america",
  "latinoamerica",
  "spain",
  "espana",
  "mexico",
  "brasil",
  "brazil",
  "portugal",
]);

const isNamedRegionToken = (token: string) =>
  MEANINGFUL_REGION_WORDS.has(token.normalize("NFD").replace(/\p{M}+/gu, ""));

/** What is left of a title after removing language, codec, layout and generic words. */
function distinctiveAudioTitle(title: string | undefined, lang: string): string {
  const base = legacyLabelBase((title ?? "").trim());
  if (!base) return "";
  const tokenize = (value: string) =>
    value
      .replace(/[()[\]{}:;|,/\\]+/g, " ")
      .split(/[^\p{L}\p{N}+]+/u)
      .filter(Boolean);
  const language = normalizeLang(lang);
  // Only strip ambiguous region/short-code tokens when the title clearly names
  // a language or repeats the saved language code. "Studio X", "Studio MA" and
  // "Studio HR" stay distinct names.
  const isCanonicalLanguageName = (token: string) =>
    isKnownLanguage(token) && normalizeText(languageName(token)) === token;
  const matchesSavedLanguageCode = (token: string) =>
    /^[a-z]{2,3}$/i.test(token) &&
    isKnownLanguage(token) &&
    !!language &&
    language !== "und" &&
    normalizeLang(token) === language;
  const languageBase = language.split("-")[0] ?? language;
  const matchesSavedLanguageName = (token: string) =>
    isCanonicalLanguageName(token) &&
    !!language &&
    language !== "und" &&
    normalizeLang(token) === languageBase;
  const matchesSavedLanguage = (token: string) =>
    matchesSavedLanguageName(token) || matchesSavedLanguageCode(token);
  const baseTokens = tokenize(normalizeText(base));
  const languageTokenIndexes = baseTokens
    .map((token, index) =>
      language && language !== "und"
        ? matchesSavedLanguage(token)
          ? index
          : -1
        : isCanonicalLanguageName(token) || (/^[a-z]{2,3}$/i.test(token) && isKnownLanguage(token))
          ? index
          : -1,
    )
    .filter((index) => index >= 0);
  // Regional qualifiers ("US" in "English (US)") are stripped only when they
  // directly follow/bracket a language token. A studio name that happens to end
  // in a region-like token ("English Studio US") stays distinct.
  const regionQualifierIndexes = new Set<number>();
  const queue = [...languageTokenIndexes];
  while (queue.length > 0) {
    const index = queue.pop()!;
    for (const next of [index - 1, index + 1]) {
      if (next < 0 || next >= baseTokens.length) continue;
      if (regionQualifierIndexes.has(next)) continue;
      if (!namedRegionToken(baseTokens[next])) continue;
      regionQualifierIndexes.add(next);
      queue.push(next);
    }
  }
  let cleaned = normalizeText(base);
  if (language && language !== "und") {
    const fullName = normalizeText(languageName(language));
    if (fullName) cleaned = cleaned.replace(new RegExp(escapeRegExp(fullName), "g"), " ");
  }
  cleaned = cleaned
    .replace(/\b[1-9](?:\.\d)+\b/g, " ")
    // Remove hyphenated codec names before tokenizing so "AC-3" does not leave "3".
    .replace(/\b(?:e-?ac-?3|ac-?3)\b/g, " ")
    .replace(/\bdts(?:\s*:\s*x|-hd(?:\s+(?:ma|hr|hra))?)?\b/g, " ")
    .replace(/\b(?:mpeg-?[12]|he-?aac)\b/g, " ")
    .replace(/\bdd\+(?!\w)/g, " ")
    .replace(/\b\d+(?:\.\d+)?\s*(?:ch|chs|channel|channels)\b/g, " ")
    .replace(/\b(?:track|audio|stream)\s+\d+\b/g, " ");
  const tokens = tokenize(cleaned);
  // Map each surviving region token occurrence back to its base token position,
  // so "English (US) Studio US" removes only the qualifier, not the studio word.
  const baseRegionIndexes = new Map<string, number[]>();
  baseTokens.forEach((token, index) => {
    if (!namedRegionToken(token)) return;
    const list = baseRegionIndexes.get(token) ?? [];
    list.push(index);
    baseRegionIndexes.set(token, list);
  });
  const usedRegionOccurrences = new Map<string, number>();
  const qualifierTokens = new Set<number>();
  tokens.forEach((token, index) => {
    if (!namedRegionToken(token)) return;
    const used = usedRegionOccurrences.get(token) ?? 0;
    usedRegionOccurrences.set(token, used + 1);
    const baseIndex = baseRegionIndexes.get(token)?.[used];
    if (baseIndex != null && regionQualifierIndexes.has(baseIndex)) qualifierTokens.add(index);
  });
  if (!language || language === "und") {
    // Untagged tracks have no language tag: a title like "English Dub" must
    // keep its language word, or it would collide with "French Dub". Regional
    // qualifiers ("English (US) Dub" vs "English (UK) Dub") are meaningful
    // here and must survive, while a title that only names a language/region/
    // format ("English", "English (US)", "English 5.1") stays generic.
    const isLanguageIdentityToken = (token: string) =>
      isCanonicalLanguageName(token) || (/^[a-z]{2,3}$/i.test(token) && isKnownLanguage(token));
    const kept = tokens
      .map((token, index) => ({ token, qualifier: qualifierTokens.has(index) }))
      .filter(({ token }) => !GENERIC_AUDIO_WORDS.has(token));
    const meaningful = kept.filter(({ token }) => !isLanguageIdentityToken(token));
    const hasNonRegionMeaningful = meaningful.some(
      ({ token, qualifier }) =>
        !(qualifier && namedRegionToken(token) && !isNamedRegionToken(token)),
    );
    return hasNonRegionMeaningful ? kept.map(({ token }) => token).join(" ") : "";
  }
  return tokens
    .filter((token, index) => {
      if (GENERIC_AUDIO_WORDS.has(token)) return false;
      if (matchesSavedLanguage(token)) return false;
      if (qualifierTokens.has(index) && !isNamedRegionToken(token)) return false;
      return true;
    })
    .join(" ");
}

function languageParts(raw?: string): { base: string; region: string } {
  const normalized = normalizeLang(raw);
  if (!normalized || normalized === "und") return { base: "", region: "" };
  const [base, canonicalRegion] = normalized.split("-");
  // Prefer the canonical region (es-MX folds into es-419) over the raw tag.
  const match = normalize(raw).match(/^[a-z]{2,3}[-_]([a-z]{2}|\d{3})$/);
  const region = canonicalRegion ?? (match ? match[1] : "");
  return { base, region };
}

/**
 * Same language family. A bare tag (spa, por) has an unknown region; two
 * explicitly different regions (pt-BR vs pt-PT, es-419 vs es-ES) do not match.
 */
function languageCompatible(a?: string, b?: string): boolean {
  const x = languageParts(a);
  const y = languageParts(b);
  if (!x.base || x.base !== y.base) return false;
  if (x.region && y.region && x.region !== y.region) return false;
  return true;
}

/**
 * Matches the track a viewer picked earlier for this title on a later play that
 * may come from a different file. Exact same-file restoration stays with
 * selectPlaybackAudio; this adds cross-file fallbacks without guessing between
 * indistinguishable tracks. Strong matches (distinctive language + label) are an
 * explicit manual choice and bypass allow(); shape-only matches obey it.
 */
export function selectRememberedAudio(
  tracks: TrackInfo[],
  saved?: PlaybackAudioChoice | null,
  allow: (tracks: TrackInfo[]) => TrackInfo[] = (list) => list,
): TrackInfo | null {
  if (!isPlaybackAudioChoice(saved)) return null;
  const lang = normalizeLang(saved.lang);
  const rawTitle = normalizeText(saved.title);
  const hasIdentity =
    !!lang ||
    !!rawTitle ||
    !!audioCodecKey(saved) ||
    !!normalize(saved.channels) ||
    saved.channelCount != null;
  if (!hasIdentity) return null;
  const distinctive = distinctiveAudioTitle(saved.title, lang);
  // Untagged tracks only match an explicit, unique distinctive title; no id or exact fallback.
  if (!lang || lang === "und") {
    if (!distinctive) return null;
    const named = tracks.filter((track) => {
      const trackLang = normalizeLang(track.lang);
      if (trackLang && trackLang !== "und") return false;
      return distinctiveAudioTitle(track.title, "") === distinctive;
    });
    return named.length === 1 ? named[0] : null;
  }
  if (distinctive) {
    const exact = selectPlaybackAudio(tracks, { ...saved, id: "" });
    if (exact) return exact;
    const titled = tracks.filter(
      (track) =>
        languageCompatible(track.lang, saved.lang) &&
        distinctiveAudioTitle(track.title, lang) === distinctive,
    );
    if (titled.length === 1) return titled[0];
    if (titled.length > 1) {
      const narrowed = titled.filter((track) => sameAudioShape(track, saved));
      return narrowed.length === 1 ? narrowed[0] : null;
    }
    // A real label absent in the new file is not evidence for another dub or commentary.
    return null;
  }
  // Only when the saved label was absent or merely described the format may a
  // unique matching audio format identify the track. Skip block-listed names here.
  const shaped = allow(tracks).filter((track) => {
    if (normalizeLang(track.lang) !== lang || !sameAudioShape(track, saved)) return false;
    // Do not cross explicitly different regions (en-GB vs en-US) on a shape-only match.
    const trackParts = languageParts(track.lang);
    const savedParts = languageParts(saved.lang);
    if (trackParts.region && savedParts.region && trackParts.region !== savedParts.region) {
      return false;
    }
    return true;
  });
  return shaped.length === 1 ? shaped[0] : null;
}
