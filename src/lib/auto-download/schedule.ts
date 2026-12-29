import type { AutoDlSeries } from "@/lib/auto-download";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const CHECK_INTERVAL_MS = 6 * HOUR_MS;
/** Sources rarely exist the minute an episode airs. */
export const AFTER_AIR_MS = 10 * MINUTE_MS;
export const RETRY_MS = HOUR_MS;
/** After this an episode without a source goes back to the normal interval. */
export const RETRY_FOR_MS = DAY_MS;
/** A date without a time reads as midnight UTC, up to a day or more before the episode airs. */
export const RETRY_FOR_DATE_MS = 2 * DAY_MS;
const DATE_ONLY_MS = 26 * HOUR_MS;
/** By then it is no longer on TV, and the first sources are there. */
const ENDED_MS = 2 * HOUR_MS;
/** Between the start of two checks, so one that fails at once is not repeated in a loop. */
export const MIN_GAP_MS = 5 * MINUTE_MS;

/** How many more episodes the series may take. */
export function episodesLeft(series: AutoDlSeries): number {
  if (series.stop.kind !== "count") return Infinity;
  const taken = series.grabbedCount - (series.stop.from ?? series.grabbedCount);
  return Math.max(0, series.stop.value - taken);
}

export function limitReached(series: AutoDlSeries): boolean {
  return episodesLeft(series) === 0;
}

/**
 * When somebody who opens Harbor can expect to get the episode. A date without a time reads as midnight UTC, and
 * nine in the evening in New York is 26 hours after that.
 */
export function outAt(airDate: number): number {
  return airDate + (airDate % DAY_MS === 0 ? DATE_ONLY_MS : 0) + ENDED_MS;
}

/**
 * When a series is due: soon after its next episode airs, every hour while a new episode is still
 * missing, and otherwise every six hours.
 */
export function seriesCheckAt(series: AutoDlSeries, now: number): number {
  if (series.lastCheckedAt == null) return Math.min(series.addedAt, now);
  const checkedAt = Math.min(series.lastCheckedAt, now);
  let due = checkedAt + CHECK_INTERVAL_MS;

  const next = series.nextAirDate;
  if (next != null && next + AFTER_AIR_MS > checkedAt) due = Math.min(due, next + AFTER_AIR_MS);

  // A passed date that is still the next one means the episode list has not loaded since.
  const missed = next != null && next <= checkedAt ? next : null;
  const aired = Math.max(missed ?? 0, series.airedAt ?? 0);
  const retryFor = aired % DAY_MS === 0 ? RETRY_FOR_DATE_MS : RETRY_FOR_MS;
  if ((series.waiting || missed != null) && checkedAt < aired + retryFor) {
    due = Math.min(due, checkedAt + RETRY_MS);
  }
  return due;
}

/** When the next check is due, or `Infinity` when no series can take another episode. */
export function nextCheckAt(list: AutoDlSeries[], lastRunAt: number, now: number): number {
  const open = list.filter((series) => !limitReached(series));
  const due = Math.min(...open.map((series) => seriesCheckAt(series, now)));
  return Math.max(due, Math.min(lastRunAt, now) + MIN_GAP_MS);
}

/** The series to check now, the one that has waited longest first. */
export function dueSeries(list: AutoDlSeries[], now: number): AutoDlSeries[] {
  return list
    .filter((series) => !limitReached(series) && seriesCheckAt(series, now) <= now)
    .sort((a, b) => seriesCheckAt(a, now) - seriesCheckAt(b, now));
}

/** The due series with an episode that has aired and is not saved yet. */
export function missingEpisodes(list: AutoDlSeries[], now: number): AutoDlSeries[] {
  return dueSeries(list, now).filter(
    (series) =>
      series.waiting || (series.nextAirDate != null && series.nextAirDate + AFTER_AIR_MS <= now),
  );
}
