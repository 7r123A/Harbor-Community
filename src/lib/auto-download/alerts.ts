import type { AutoDlSeries } from "@/lib/auto-download";
import { AFTER_AIR_MS, limitReached } from "./schedule";

export type EpisodeAlert = { at: number; title: string; body: string };

/** One alert per series, at the moment an open Harbor would look for the episode itself. */
export function episodeAlerts(
  list: AutoDlSeries[],
  body: string,
  now = Date.now(),
): EpisodeAlert[] {
  return list
    .filter((series) => series.nextAirDate != null && !limitReached(series))
    .map((series) => ({ at: series.nextAirDate! + AFTER_AIR_MS, title: series.title, body }))
    .filter((alert) => alert.at > now)
    .sort((a, b) => a.at - b.at);
}
