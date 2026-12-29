import type { AutoDlSeries } from "@/lib/auto-download";
import { shareDeepLink } from "@/lib/deep-link";
import { episodesLeft, outAt } from "./schedule";

export type EpisodeAlert = { at: number; title: string; body: string; deepLink: string };

/** One alert for each date Harbor knows, because nobody may open it between two episodes. */
export function episodeAlerts(
  list: AutoDlSeries[],
  body: string,
  now = Date.now(),
): EpisodeAlert[] {
  return list
    .flatMap((series) => {
      // A check may have passed a date without a time before the episode was really out.
      const missing = series.waiting ? series.airedAt : null;
      return [missing, series.nextAirDate, ...series.laterAirDates]
        .filter((date) => date != null)
        .slice(0, episodesLeft(series))
        .map((date) => ({
          at: outAt(date),
          title: series.title,
          body,
          deepLink: shareDeepLink("series", series.id),
        }));
    })
    .filter((alert) => alert.at > now)
    .sort((a, b) => a.at - b.at);
}
