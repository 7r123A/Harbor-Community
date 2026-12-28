import type { AutoDlSeries } from "@/lib/auto-download";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

export const CHECK_INTERVAL_MS = 6 * HOUR_MS;
/** Sources rarely exist the minute an episode airs. */
export const AFTER_AIR_MS = 10 * MINUTE_MS;
export const RETRY_MS = HOUR_MS;
/** After this an episode without a source goes back to the normal interval. */
export const RETRY_FOR_MS = 24 * HOUR_MS;
/** Longer than one check may take, so a check that was cut off is not repeated at once. */
export const NEW_SERIES_MS = 15 * MINUTE_MS;

export function limitReached(series: AutoDlSeries): boolean {
  return (
    series.stop.kind === "count" &&
    series.grabbedCount - (series.stop.from ?? series.grabbedCount) >= series.stop.value
  );
}

function seriesCheckAt(series: AutoDlSeries, lastRunAt: number): number {
  if (series.lastCheckedAt == null) return lastRunAt + NEW_SERIES_MS;
  const next = series.nextAirDate;
  if (next != null && next + AFTER_AIR_MS > lastRunAt) return next + AFTER_AIR_MS;
  const aired = Math.max(next ?? 0, series.airedAt ?? 0);
  if (series.lastError && lastRunAt < aired + RETRY_FOR_MS) return lastRunAt + RETRY_MS;
  return Infinity;
}

/**
 * When the next check is due: soon after the next episode airs, every hour while a new episode has
 * no source yet, and otherwise every six hours.
 */
export function nextCheckAt(list: AutoDlSeries[], lastRunAt: number): number {
  let due = lastRunAt + CHECK_INTERVAL_MS;
  for (const series of list) {
    if (!limitReached(series)) due = Math.min(due, seriesCheckAt(series, lastRunAt));
  }
  return due;
}
