import { useEffect, useState } from "react";
import { lruSet } from "../../cache";
import { isKeyRefused } from "./refused-key";
import { get } from "./tmdb-client";

type TitleType = "movie" | "series";

const IMDB_CACHE_MAX = 3000;
const IMDB_CACHE_KEY = "harbor.tmdb.imdb.v1";
const imdbCache = new Map<string, string | null>();
const inflightImdb = new Map<string, Promise<string | null>>();
const imdbSubs = new Map<string, Set<() => void>>();
let imdbLoaded = false;
let imdbSaveTimer: number | null = null;

const RETRY_MS = 60_000;
// Longer than RETRY_MS, so that everything that failed together may be asked again by then.
const RETRY_SHOWN_MS = 90_000;
const RETRY_SHOWN_MAX_MS = 16 * RETRY_SHOWN_MS;
/** Ids TMDB gave no answer about. They count as "none", so that nothing on screen waits for them. */
const unanswered = new Map<string, { key: string; retryAt: number; type?: TitleType }>();
let retryTimer: number | null = null;
let retryWait = RETRY_SHOWN_MS;
let watchingConnection = false;

function known(ids: Map<string, string | null>, id: string): string | null | undefined {
  const value = ids.get(id);
  return value === undefined && unanswered.has(id) ? null : value;
}

/** Whether TMDB just failed to answer about this id. Another key may well get the answer. */
function failedLately(id: string, key: string): boolean {
  const miss = unanswered.get(id);
  return miss?.key === key && miss.retryAt > Date.now();
}

function noAnswer(
  id: string,
  key: string,
  notify: (id: string) => void,
  type?: TitleType,
): undefined {
  lruSet(unanswered, id, { key, retryAt: Date.now() + RETRY_MS, type }, IMDB_CACHE_MAX);
  notify(id);
  retryLater();
}

function answered(id: string) {
  unanswered.delete(id);
  retryWait = RETRY_SHOWN_MS;
}

const onScreen = (id: string) => imdbSubs.has(id) || tmdbSubs.has(id);

function retryLater() {
  if (!watchingConnection) {
    watchingConnection = true;
    window.addEventListener?.("online", () => {
      for (const miss of unanswered.values()) miss.retryAt = 0;
      retryWait = RETRY_SHOWN_MS;
      retryShown();
    });
  }
  retryTimer ??= window.setTimeout(() => {
    retryTimer = null;
    retryWait = Math.min(retryWait * 2, RETRY_SHOWN_MAX_MS);
    retryShown();
  }, retryWait);
}

/** Cards look an id up once, so without this they keep the plain poster and no rating until reopened. */
function retryShown() {
  for (const [id, { key, type }] of unanswered) {
    if (!onScreen(id) || isKeyRefused(key)) continue;
    if (failedLately(id, key)) retryLater();
    else void (id.startsWith("tt") ? tmdbIdFromImdb(key, id, type) : tmdbImdbId(key, id));
  }
}

/** Only real ids: "none" is asked for again after a restart, as TMDB may have the id by now. */
function saveIds(key: string, cache: Map<string, string | null>) {
  localStorage.setItem(key, JSON.stringify(Object.fromEntries([...cache].filter(([, id]) => id))));
}

function loadImdbCache() {
  if (imdbLoaded) return;
  imdbLoaded = true;
  try {
    const raw = localStorage.getItem(IMDB_CACHE_KEY);
    if (raw) {
      const obj = JSON.parse(raw) as Record<string, string | null>;
      // Older versions saved a "none" as well, also for a failed request.
      for (const [k, v] of Object.entries(obj)) if (v) imdbCache.set(k, v);
    }
  } catch {
    /* ignore */
  }
}

function persistImdbSoon() {
  if (imdbSaveTimer) clearTimeout(imdbSaveTimer);
  imdbSaveTimer = window.setTimeout(() => {
    try {
      saveIds(IMDB_CACHE_KEY, imdbCache);
    } catch {
      /* ignore */
    }
  }, 5000);
}

function notifyImdb(metaId: string) {
  imdbSubs.get(metaId)?.forEach((fn) => fn());
}

export function tmdbImdbCached(metaId?: string): string | null | undefined {
  if (!metaId) return undefined;
  if (metaId.startsWith("tt")) return metaId;
  if (!metaId.startsWith("tmdb:")) return undefined;
  loadImdbCache();
  return known(imdbCache, metaId);
}

const TMDB_TITLE = /^tmdb:(movie|tv):(\d+)$/;

/** Whether TMDB has yet to say which IMDb id this title has. */
export function tmdbImdbPending(key: string, metaId: string): boolean {
  return !!key && TMDB_TITLE.test(metaId) && tmdbImdbCached(metaId) === undefined;
}

export function subscribeTmdbImdb(metaId: string, fn: () => void): () => void {
  let set = imdbSubs.get(metaId);
  if (!set) {
    set = new Set();
    imdbSubs.set(metaId, set);
  }
  set.add(fn);
  return () => {
    const s = imdbSubs.get(metaId);
    if (!s) return;
    s.delete(fn);
    if (s.size === 0) imdbSubs.delete(metaId);
  };
}

export function useTmdbImdbId(metaId?: string): string | null | undefined {
  const [v, setV] = useState<string | null | undefined>(() => tmdbImdbCached(metaId));
  useEffect(() => {
    setV(tmdbImdbCached(metaId));
    if (!metaId || metaId.startsWith("tt")) return;
    return subscribeTmdbImdb(metaId, () => setV(tmdbImdbCached(metaId)));
  }, [metaId]);
  return v;
}

export async function tmdbImdbId(key: string, metaId: string): Promise<string | null> {
  if (metaId.startsWith("tt")) return metaId;
  if (!key) return null;
  const match = metaId.match(TMDB_TITLE);
  if (!match) return null;
  const [, kind, id] = match;
  loadImdbCache();
  const cached = imdbCache.get(metaId);
  if (cached !== undefined || failedLately(metaId, key)) return cached ?? null;
  const request = `${key} ${metaId}`;
  if (inflightImdb.has(request)) return inflightImdb.get(request)!;
  const p = (async () => {
    const data = await get<{ imdb_id?: string | null }>(key, `${kind}/${id}/external_ids`);
    if (!data) return noAnswer(metaId, key, notifyImdb) ?? null;
    answered(metaId);
    const imdb = data.imdb_id?.startsWith("tt") ? data.imdb_id : null;
    lruSet(imdbCache, metaId, imdb, IMDB_CACHE_MAX);
    persistImdbSoon();
    notifyImdb(metaId);
    if (imdb && !tmdbFromImdbCached(imdb)) {
      lruSet(tmdbCache, imdb, metaId, TMDB_CACHE_MAX);
      persistTmdbSoon();
      notifyTmdb(imdb);
    }
    return imdb;
  })().finally(() => inflightImdb.delete(request));
  inflightImdb.set(request, p);
  return p;
}

const TMDB_CACHE_MAX = 3000;
const TMDB_CACHE_KEY = "harbor.imdb.tmdb.v1";
const tmdbCache = new Map<string, string | null>();
/** What TMDB listed under an IMDb id since the start. It can be both a film and a series. */
const tmdbKinds = new Map<string, Record<TitleType, string | null>>();
const inflightTmdb = new Map<string, Promise<void>>();
const tmdbSubs = new Map<string, Set<() => void>>();
let tmdbLoaded = false;
let tmdbSaveTimer: number | null = null;

function loadTmdbCache() {
  if (tmdbLoaded) return;
  tmdbLoaded = true;
  try {
    const raw = localStorage.getItem(TMDB_CACHE_KEY);
    if (raw) {
      const obj = JSON.parse(raw) as Record<string, string | null>;
      for (const [k, v] of Object.entries(obj)) if (v) tmdbCache.set(k, v);
    }
  } catch {
    /* ignore */
  }
}

function persistTmdbSoon() {
  if (tmdbSaveTimer) clearTimeout(tmdbSaveTimer);
  tmdbSaveTimer = window.setTimeout(() => {
    try {
      // One id cannot stand for both kinds after a restart, so such a title is asked for again.
      const ofOneKind = [...tmdbCache].filter(([id]) => {
        const kinds = tmdbKinds.get(id);
        return !kinds?.movie || !kinds.series;
      });
      saveIds(TMDB_CACHE_KEY, new Map(ofOneKind));
    } catch {
      /* ignore */
    }
  }, 5000);
}

function notifyTmdb(imdbId: string) {
  tmdbSubs.get(imdbId)?.forEach((fn) => fn());
}

/** Records an ID pair supplied together by a metadata provider. */
export function rememberTmdbImdbPair(tmdbId: string, imdbId: string): void {
  if (!/^tmdb:(movie|tv):[1-9]\d*$/.test(tmdbId) || !/^tt\d+$/.test(imdbId)) return;
  loadImdbCache();
  loadTmdbCache();
  if (imdbCache.get(tmdbId) === imdbId && tmdbCache.get(imdbId) === tmdbId) return;
  lruSet(imdbCache, tmdbId, imdbId, IMDB_CACHE_MAX);
  lruSet(tmdbCache, imdbId, tmdbId, TMDB_CACHE_MAX);
  if (typeof window !== "undefined") {
    persistImdbSoon();
    persistTmdbSoon();
  }
  notifyImdb(tmdbId);
  notifyTmdb(imdbId);
}

export function tmdbFromImdbCached(imdbId?: string): string | null | undefined {
  if (!imdbId || !imdbId.startsWith("tt")) return undefined;
  loadTmdbCache();
  return known(tmdbCache, imdbId);
}

export function subscribeImdbTmdb(imdbId: string, fn: () => void): () => void {
  let set = tmdbSubs.get(imdbId);
  if (!set) {
    set = new Set();
    tmdbSubs.set(imdbId, set);
  }
  set.add(fn);
  return () => {
    const s = tmdbSubs.get(imdbId);
    if (!s) return;
    s.delete(fn);
    if (s.size === 0) tmdbSubs.delete(imdbId);
  };
}

export function useTmdbIdFromImdb(imdbId?: string): string | null | undefined {
  const [v, setV] = useState<string | null | undefined>(() => tmdbFromImdbCached(imdbId));
  useEffect(() => {
    setV(tmdbFromImdbCached(imdbId));
    if (!imdbId || !imdbId.startsWith("tt")) return;
    return subscribeImdbTmdb(imdbId, () => setV(tmdbFromImdbCached(imdbId)));
  }, [imdbId]);
  return v;
}

const knownTmdbId = (imdbId: string, type?: TitleType) =>
  (type && tmdbKinds.get(imdbId)?.[type]) || tmdbCache.get(imdbId);

/** Whether the id at hand is of the other kind and TMDB may have one of this kind as well. */
function mayHaveOther(imdbId: string, type?: TitleType): boolean {
  const id = tmdbCache.get(imdbId);
  if (!id || !type || tmdbKinds.has(imdbId)) return false;
  return !id.startsWith(type === "series" ? "tmdb:tv:" : "tmdb:movie:");
}

export async function tmdbIdFromImdb(
  key: string,
  imdbId: string,
  type?: TitleType,
): Promise<string | null> {
  if (!imdbId.startsWith("tt") || !key) return null;
  loadTmdbCache();
  const cached = knownTmdbId(imdbId, type);
  const settled = cached !== undefined && !mayHaveOther(imdbId, type);
  if (settled || failedLately(imdbId, key)) return cached ?? null;
  const request = `${key} ${imdbId}`;
  const p = inflightTmdb.get(request) ?? findTmdbId(key, imdbId, type);
  if (!inflightTmdb.has(request)) {
    inflightTmdb.set(request, p);
    void p.finally(() => inflightTmdb.delete(request));
  }
  await p;
  return knownTmdbId(imdbId, type) ?? null;
}

async function findTmdbId(key: string, imdbId: string, type?: TitleType): Promise<void> {
  const data = await get<{
    movie_results?: { id: number }[];
    tv_results?: { id: number }[];
  }>(key, `find/${imdbId}`, { external_source: "imdb_id" });
  if (!data) return noAnswer(imdbId, key, notifyTmdb, type);
  answered(imdbId);
  const movieId = data.movie_results?.[0]?.id;
  const tvId = data.tv_results?.[0]?.id;
  const movie = movieId ? `tmdb:movie:${movieId}` : null;
  const series = tvId ? `tmdb:tv:${tvId}` : null;
  lruSet(tmdbKinds, imdbId, { movie, series }, TMDB_CACHE_MAX);
  const resolved = (type === "series" && series) || movie || series;
  lruSet(tmdbCache, imdbId, resolved, TMDB_CACHE_MAX);
  persistTmdbSoon();
  notifyTmdb(imdbId);
  for (const id of [movie, series]) {
    if (!id || tmdbImdbCached(id)) continue;
    lruSet(imdbCache, id, imdbId, IMDB_CACHE_MAX);
    persistImdbSoon();
    notifyImdb(id);
  }
}
