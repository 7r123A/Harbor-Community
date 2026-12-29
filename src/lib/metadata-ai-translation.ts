import { aiIsGroq, aiKey } from "@/lib/ai-models";
import { isTextInLanguage } from "@/lib/episode-text-language";
import type { UiLanguage } from "@/lib/i18n";
import { LANGUAGES } from "@/lib/i18n/languages";
import { effectiveTmdbLanguage } from "@/lib/providers/tmdb/tmdb-client";
import {
  pickTmdbTitle,
  shouldUseEnglishTitle,
  tmdbLanguageBase,
} from "@/lib/providers/tmdb/tmdb-title-fallback";
import { loadStoredSettings } from "@/lib/settings/load";
import type { Settings } from "@/lib/settings/types";

// TMDB leaves text in English when it has no translation for the metadata language. With
// "Translate missing text" on, those titles and descriptions go through Harbor's review
// translator: the AI Search key when one is set, Google's public translator otherwise.

type Kind = "title" | "overview";
type Entry = { text: string | undefined; englishFallback?: boolean };
type ListOptions = { language?: string; fresh?: Freshness };

const CACHE_KEY = "harbor.ai-meta-translations.v1";
const CACHE_LIMIT = 600;
/** Pages wait this long at most. A slower answer is kept for the next time. */
const MAX_WAIT_MS = 1500;
/** Text that fills in later, such as the Discord card, has time for a slow model. */
const PATIENT_WAIT_MS = 30_000;
/** Titles are asked for one by one across a page; those asked together share a request. */
const GATHER_MS = 15;
const AI_BATCH = 8;
/** A translator that keeps failing is left alone for a while instead of slowing every page. */
const FAILURES_BEFORE_PAUSE = 2;
const PAUSE_MS = 60_000;

/** The language missing text is translated into, or null while that is off. */
function targetFor(kind: Kind, settings: Settings, language: string | undefined): string | null {
  if (!settings.translateMissingText) return null;
  if (!(kind === "title" ? settings.translateTitles : settings.translateDescriptions)) return null;
  const own = tmdbLanguageBase(effectiveTmdbLanguage() || settings.tmdbLanguage);
  if (!own || own === "en") return null;
  return language && tmdbLanguageBase(language) !== own ? null : own;
}

export function translatesMissingOverviews(): boolean {
  return targetFor("overview", loadStoredSettings(), undefined) !== null;
}

let cache: Map<string, string> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function loadCache(): Map<string, string> {
  if (cache) return cache;
  cache = new Map();
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "{}");
    for (const [key, value] of Object.entries(parsed ?? {}))
      if (typeof value === "string") cache.set(key, value);
  } catch {
    /* a broken cache only means asking again */
  }
  return cache;
}

/** A translation still in use moves to the end, so the oldest unused ones go first. */
function cachedTranslation(key: string): string | undefined {
  const map = loadCache();
  const hit = map.get(key);
  if (hit == null) return undefined;
  map.delete(key);
  map.set(key, hit);
  return hit;
}

function remember(key: string, value: string): void {
  const map = loadCache();
  map.delete(key);
  map.set(key, value);
  while (map.size > CACHE_LIMIT) map.delete(map.keys().next().value!);
  saveTimer ??= setTimeout(() => {
    saveTimer = null;
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(map)));
    } catch {
      /* storage full: the translations last for this session */
    }
  }, 600);
}

function instructions(kind: Kind, target: string): string {
  const language = LANGUAGES.find((entry) => entry.code === target)?.label ?? target;
  const what = kind === "title" ? "movie, show and episode titles" : "movie and show descriptions";
  return `You translate ${what} into ${language}. Write natural, fluent ${language}, keeping names, numbers and tone. Return a text that is already in ${language} unchanged. Each text is wrapped in <rN>…</rN>; answer with every text translated inside the same tags and nothing else.`;
}

const cacheKeyOf = (kind: Kind, target: string, text: string) => `${kind}|${target}|${text}`;

let failures = 0;
let pausedUntil = 0;

function noteAnswer(all: Array<string | null>): void {
  failures = all.some(Boolean) ? 0 : failures + 1;
  if (failures < FAILURES_BEFORE_PAUSE) return;
  failures = 0;
  pausedUntil = Date.now() + PAUSE_MS;
}

/**
 * How long a cache may keep a result made of translated texts. Each result has its own, so a slow
 * text in one does not cost another its place. A text that went out untranslated shortens it to a
 * minute, and to nothing once its translation arrives: the next look gets it then.
 */
export type Freshness = { until: number };

export function freshness(): Freshness {
  return { until: Infinity };
}

export function isFresh(fresh: Freshness): boolean {
  return fresh.until > Date.now();
}

const pending = new Map<string, Promise<string | null>>();
type Answers = Array<Promise<string | null>>;
const gathering = new Map<string, { texts: string[]; answers: Promise<Answers> }>();

/** One promise per text, so that a slow one does not keep the others waiting. */
function ask(kind: Kind, target: string, texts: string[]): Answers {
  const settings = loadStoredSettings();
  const key = aiKey(settings).trim();
  const ai = key ? { key, model: settings.aiSearchModel, groq: aiIsGroq(settings) } : null;
  const translator = import("@/lib/review-translation");
  if (!ai) {
    const all = translator.then(({ googleTranslateTogether }) =>
      googleTranslateTogether(texts, target as UiLanguage, noteAnswer),
    );
    return texts.map((_, i) => all.then((answers) => answers[i]!).catch(() => null));
  }
  const answers: Answers = [];
  for (let start = 0; start < texts.length; start += AI_BATCH) {
    const part = texts.slice(start, start + AI_BATCH);
    const request = translator
      .then(({ translateReviews }) =>
        translateReviews(part, target as UiLanguage, ai, "auto", instructions(kind, target)),
      )
      .catch(() => []);
    void request.then(noteAnswer);
    part.forEach((_, i) => answers.push(request.then((all) => all[i] ?? null)));
  }
  return answers;
}

/** Adds the text to the request being gathered for its kind and language. */
function translate(kind: Kind, target: string, text: string): Promise<string | null> {
  const key = cacheKeyOf(kind, target, text);
  const running = pending.get(key);
  if (running) return running;
  const batchKey = `${kind}|${target}`;
  let batch = gathering.get(batchKey);
  if (!batch) {
    const texts: string[] = [];
    batch = {
      texts,
      answers: new Promise<void>((resolve) => setTimeout(resolve, GATHER_MS)).then(() => {
        gathering.delete(batchKey);
        return ask(kind, target, texts);
      }),
    };
    gathering.set(batchKey, batch);
  }
  const at = batch.texts.push(text) - 1;
  const one = batch.answers
    .then((all) => all[at])
    .then((text) => {
      const translated = text?.trim() || null;
      if (translated) remember(key, translated);
      return translated;
    })
    .catch(() => null)
    .finally(() => pending.delete(key));
  pending.set(key, one);
  return one;
}

async function translateMissing(
  kind: Kind,
  entries: Entry[],
  { language, patient, fresh }: ListOptions & { patient?: boolean },
): Promise<Array<string | undefined>> {
  const out = entries.map((entry) => entry.text);
  const target = targetFor(kind, loadStoredSettings(), language);
  if (!target) return out;
  const paused = Date.now() < pausedUntil;
  const waiting: Promise<void>[] = [];
  const keepUntil = (time: number) => {
    if (fresh) fresh.until = Math.min(fresh.until, time);
  };
  let missing = 0;
  let sent = false;
  entries.forEach(({ text, englishFallback }, i) => {
    const source = text?.trim();
    if (!source || (!englishFallback && isTextInLanguage(source, target))) return;
    const hit = cachedTranslation(cacheKeyOf(kind, target, source));
    if (hit != null) {
      out[i] = hit;
      return;
    }
    missing += 1;
    if (paused) return;
    waiting.push(
      translate(kind, target, source).then((translated) => {
        if (!translated) return;
        out[i] = translated;
        missing -= 1;
        if (sent) keepUntil(0);
      }),
    );
  });
  if (waiting.length > 0) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.all(waiting),
      new Promise<void>(
        (resolve) => (timer = setTimeout(resolve, patient ? PATIENT_WAIT_MS : MAX_WAIT_MS)),
      ),
    ]);
    clearTimeout(timer);
  }
  sent = true;
  if (missing > 0) keepUntil(paused ? pausedUntil : Date.now() + PAUSE_MS);
  return out.slice();
}

/** `englishFallback` says the text is known to come from TMDB's English translation. */
export function aiTranslateTitles(
  entries: Entry[],
  language?: string,
  fresh?: Freshness,
): Promise<Array<string | undefined>> {
  return translateMissing("title", entries, { language, fresh });
}

export function aiTranslateOverviews(
  entries: Entry[],
  language?: string,
  fresh?: Freshness,
): Promise<Array<string | undefined>> {
  return translateMissing("overview", entries, { language, fresh });
}

type OneOptions = ListOptions & {
  englishFallback?: boolean;
  /** Nothing waits for this text, so a slow answer is still used. */
  patient?: boolean;
};

export async function aiTranslateTitle(
  text: string | undefined,
  { englishFallback, ...opts }: OneOptions = {},
): Promise<string | undefined> {
  return (await translateMissing("title", [{ text, englishFallback }], opts))[0];
}

export async function aiTranslateOverview(
  text: string | undefined,
  { englishFallback, ...opts }: OneOptions = {},
): Promise<string | undefined> {
  return (await translateMissing("overview", [{ text, englishFallback }], opts))[0];
}

/** The TMDB title pick, translated when it fell back to English. */
export async function aiPickTmdbTitle(
  args: Parameters<typeof pickTmdbTitle>[0],
  fresh?: Freshness,
): Promise<string> {
  const picked = pickTmdbTitle(args);
  const translated = await aiTranslateTitle(picked, {
    language: args.targetLanguage ?? undefined,
    englishFallback: !!args.english?.trim() && shouldUseEnglishTitle(args),
    fresh,
  });
  return translated?.trim() || picked;
}

/**
 * TMDB's overview in the metadata language. TMDB leaves it empty when the language has none, so
 * its English one is translated then. English itself is no answer: the caller may know the text
 * in the right language from another source.
 */
export async function aiPickTmdbOverview(
  overview: string | null | undefined,
  english: string | null | undefined,
  opts: Omit<OneOptions, "englishFallback">,
): Promise<string> {
  const own = overview?.trim() || "";
  const fallback = english?.trim() || "";
  const translated = await aiTranslateOverview(own || fallback, {
    ...opts,
    englishFallback: !!fallback && (!own || own === fallback),
  });
  return !own && translated === fallback ? "" : translated?.trim() || own;
}
