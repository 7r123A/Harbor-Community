import { useEffect, useSyncExternalStore } from "react";
import {
  autoDlList,
  isAutoDownloaded,
  recordGrab,
  updateAutoDownload,
  type AutoDlSeries,
} from "@/lib/auto-download";
import { meta as fetchMeta, narrowMediaType, type Meta } from "@/lib/cinemeta";
import { enqueueDownload } from "@/lib/download/downloads-store";
import { resolveMeta } from "@/lib/meta-resource";
import { isAndroidTv, usesAndroidMpv } from "@/lib/platform";
import { tmdbImdbId } from "@/lib/providers/tmdb/tmdb-imdb-resolve";
import { gatherContext, readAuthKey, type AutoDlContext } from "./context";
import { eligibleEpisodes, grabKey, unairedDates } from "./episodes";
import { resolveBestDownload } from "./resolve";
import {
  MIN_GAP_MS,
  dueSeries,
  limitReached,
  missingEpisodes,
  nextCheckAt,
  seriesCheckAt,
} from "./schedule";

const FIRST_DELAY_MS = 30_000;
/** On a phone, where the alert for an episode that is out may just have opened Harbor. */
const QUICK_DELAY_MS = 3_000;
const TICK_MS = 30_000;
const RUN_BUDGET_MS = 8 * 60 * 1000;
const ENQUEUE_TIMEOUT_MS = 60_000;
const BETWEEN_SERIES_MS = 500;
const MAX_CONCURRENT = 2;

let running = false;
let runGen = 0;
let nextRunAt: number | null = null;
let lastRunAt: number | null = null;
const checkingIds = new Set<string>();
const claimedKeys = new Set<string>();
const stateListeners = new Set<() => void>();

function notifyState(): void {
  stateListeners.forEach((l) => l());
}

function subscribeState(fn: () => void): () => void {
  stateListeners.add(fn);
  return () => stateListeners.delete(fn);
}

/** When this series is checked next, which can be later than the next check of another one. */
export function useNextCheckAt(series: AutoDlSeries, now: number): number | null {
  const read = () => {
    if (nextRunAt == null || lastRunAt == null) return nextRunAt;
    return Math.max(lastRunAt + MIN_GAP_MS, seriesCheckAt(series, now));
  };
  return useSyncExternalStore(subscribeState, read, read);
}

export function useIsChecking(id: string): boolean {
  return useSyncExternalStore(
    subscribeState,
    () => checkingIds.has(id),
    () => checkingIds.has(id),
  );
}

export function useIsRunning(): boolean {
  return useSyncExternalStore(
    subscribeState,
    () => running,
    () => running,
  );
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    p.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function createLimiter(max: number) {
  let active = 0;
  const queue: Array<() => void> = [];
  const next = () => {
    active--;
    queue.shift()?.();
  };
  return function run<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        active++;
        fn().then(resolve, reject).finally(next);
      };
      if (active < max) start();
      else queue.push(start);
    });
  };
}

type SeriesResolution = { meta: Meta | null; imdbId: string | null };

async function seriesImdbId(series: AutoDlSeries, ctx: AutoDlContext): Promise<string | null> {
  if (series.id.startsWith("tt")) return series.id;
  if (series.imdbId) return series.imdbId;
  if (!ctx.settings.tmdbKey) return null;
  const resolved = await tmdbImdbId(ctx.settings.tmdbKey, series.id).catch(() => null);
  if (resolved) updateAutoDownload(series.id, { imdbId: resolved });
  return resolved;
}

async function seriesMeta(series: AutoDlSeries, ctx: AutoDlContext): Promise<SeriesResolution> {
  if (narrowMediaType(series.type) !== "series") return { meta: null, imdbId: null };
  const imdbId = await seriesImdbId(series, ctx);
  const lookupId = imdbId ?? series.id;
  const direct = await fetchMeta("series", lookupId).catch(() => null);
  if (direct) return { meta: direct, imdbId };
  const viaAddon = await resolveMeta(readAuthKey(), "series", lookupId).catch(() => null);
  return { meta: viaAddon, imdbId };
}

async function processSeries(
  series: AutoDlSeries,
  ctx: AutoDlContext,
  grabbed: Set<string>,
  limit: ReturnType<typeof createLimiter>,
  signal: AbortSignal,
  gen: number,
): Promise<void> {
  // Before the first request, so a series that hangs does not come first again in the next check.
  updateAutoDownload(series.id, { lastCheckedAt: Date.now() });
  const { meta: m, imdbId } = await seriesMeta(series, ctx);
  if (gen !== runGen) return;
  const now = Date.now();
  const justAired = m && series.nextAirDate != null && series.nextAirDate <= now;
  const [nextAirDate = null, ...laterAirDates] = m ? unairedDates(m) : [];
  updateAutoDownload(series.id, {
    lastCheckedAt: now,
    ...(m ? { nextAirDate, laterAirDates } : {}),
    airedAt: justAired ? series.nextAirDate : series.airedAt,
    lastError: m ? null : "couldn't load episodes",
  });
  if (!m || signal.aborted) return;

  if (series.stop.kind === "count" && series.stop.from == null) {
    updateAutoDownload(series.id, { stop: { ...series.stop, from: series.grabbedCount } });
  }
  for (const k of series.grabbedKeys) grabbed.add(k);

  const fresh = autoDlList().find((s) => s.id === series.id) ?? series;
  const eps = eligibleEpisodes(fresh, m, grabbed);
  // Set before the search: a check that is cut off here leaves the episode waiting.
  updateAutoDownload(series.id, { waiting: eps.length > 0 });
  if (eps.length === 0) return;

  let attempted = 0;
  let found = 0;
  let saved = 0;
  await Promise.all(
    eps.map((ep) =>
      limit(async () => {
        if (signal.aborted || gen !== runGen) return;
        const current = autoDlList().find((s) => s.id === series.id);
        if (!current || limitReached(current)) return;
        const key = grabKey(series.id, ep.season, ep.episode);
        if (grabbed.has(key) || claimedKeys.has(key)) return;
        attempted += 1;
        const hit = await resolveBestDownload(m, ep, {
          allowP2p: current.allowP2p,
          maxHeight: current.maxHeight,
          imdbId,
          debrids: ctx.debrids,
          addons: ctx.addons,
          signal,
        });
        if (hit) found += 1;
        if (!hit || signal.aborted || gen !== runGen) return;
        if (grabbed.has(key) || claimedKeys.has(key)) return;
        grabbed.add(key);
        claimedKeys.add(key);
        try {
          await withTimeout(
            enqueueDownload({
              meta: m,
              episode: ep,
              streamLabel: hit.label,
              url: hit.url,
              headers: hit.headers ?? null,
              auto: true,
            }),
            ENQUEUE_TIMEOUT_MS,
          );
          recordGrab(series.id, key, `S${ep.season}E${ep.episode}`);
          saved += 1;
        } catch {
          grabbed.delete(key);
        } finally {
          claimedKeys.delete(key);
        }
      }),
    ),
  );
  if (signal.aborted || gen !== runGen) return;
  updateAutoDownload(series.id, {
    waiting: saved < attempted,
    ...(attempted > 0 && found === 0 ? { lastError: "no sources found" } : {}),
  });
}

async function runSeriesList(
  list: AutoDlSeries[],
  signal: AbortSignal,
  gen: number,
): Promise<void> {
  const ctx = await gatherContext();
  if (signal.aborted || gen !== runGen) return;
  const grabbed = new Set<string>();
  const limit = createLimiter(MAX_CONCURRENT);
  for (const series of list) {
    if (signal.aborted || gen !== runGen) break;
    if (!isAutoDownloaded(series.id)) continue;
    if (gen === runGen) {
      checkingIds.add(series.id);
      notifyState();
    }
    try {
      await processSeries(series, ctx, grabbed, limit, signal, gen);
    } finally {
      if (gen === runGen) {
        checkingIds.delete(series.id);
        notifyState();
      }
    }
    await delay(BETWEEN_SERIES_MS);
  }
}

export async function runAutoDownloadCheck(list = autoDlList()): Promise<boolean> {
  if (running) return false;
  if (list.length === 0) return false;
  running = true;
  lastRunAt = Date.now();
  const gen = ++runGen;
  const controller = new AbortController();
  let budget: ReturnType<typeof setTimeout> | undefined;
  try {
    notifyState();
    const deadline = new Promise<void>((resolve) => {
      budget = setTimeout(() => {
        controller.abort();
        resolve();
      }, RUN_BUDGET_MS);
    });
    await Promise.race([runSeriesList(list, controller.signal, gen), deadline]);
  } catch {
    // Whatever was not reached stays due.
  } finally {
    if (budget) clearTimeout(budget);
    running = false;
    if (checkingIds.size > 0) checkingIds.clear();
    notifyState();
  }
  return true;
}

/**
 * Compares the clock instead of trusting one long timer: a timer stands still while the computer
 * sleeps or Android has frozen the app, and the check must run as soon as Harbor is back.
 */
export function useAutoDownloadRunner(): void {
  useEffect(() => {
    const phone = usesAndroidMpv() && !isAndroidTv();
    const quick = phone && missingEpisodes(autoDlList(), Date.now()).length > 0;
    const firstAt = Date.now() + (quick ? QUICK_DELAY_MS : FIRST_DELAY_MS);
    const tick = () => {
      const now = Date.now();
      const due = lastRunAt == null ? firstAt : nextCheckAt(autoDlList(), lastRunAt, now);
      if (due !== nextRunAt) {
        nextRunAt = due;
        notifyState();
      }
      // Offline, every series would fail and wait for its next turn.
      if (now < due || navigator.onLine === false) return;
      // The quick check takes only what is out, the rest follows when Harbor has settled.
      if (lastRunAt != null) void runAutoDownloadCheck(dueSeries(autoDlList(), now));
      else {
        // The series it was for may be gone by now, and an empty check would never be followed by another.
        const missing = quick ? missingEpisodes(autoDlList(), now) : [];
        void runAutoDownloadCheck(missing.length > 0 ? missing : undefined);
      }
    };
    tick();
    const first = setTimeout(tick, QUICK_DELAY_MS);
    const timer = window.setInterval(tick, TICK_MS);
    window.addEventListener("online", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(first);
      window.clearInterval(timer);
      window.removeEventListener("online", tick);
      document.removeEventListener("visibilitychange", tick);
      nextRunAt = null;
      notifyState();
    };
  }, []);
}
