import { isCwDismissed } from "@/lib/cw-dismiss";
import { adoptRemoteResume, readResumeEntry, saveResumeBatch } from "@/lib/resume";
import { episodeFromVideoId, stoppedAt, type LibraryItem } from "@/lib/stremio";

/** Stores the places of a loaded Stremio library that are newer than the ones here. */
export function takeStremioPlaces(items: readonly LibraryItem[]): void {
  const entries: Parameters<typeof saveResumeBatch>[0] = [];
  for (const i of items) {
    // A dismissed card must not get its resume re-created from a library
    // timestamp; genuine progress is already visible to isCwDismissed.
    if (!i.state?.timeOffset || i.state.timeOffset <= 0 || isCwDismissed(i)) continue;
    const vid = i.state.video_id ?? "";
    const kitsuThreeSeg = /^(kitsu|mal|anilist|anidb):/.test(i._id) && vid.split(":").length === 3;
    const se = kitsuThreeSeg ? null : episodeFromVideoId(i.state.video_id);
    const season = i.state.season ?? (kitsuThreeSeg ? 1 : se?.season);
    const episode = i.state.episode ?? (kitsuThreeSeg ? Number(vid.split(":")[2]) : se?.episode);
    const local = readResumeEntry(i._id, season, episode);
    const at = stoppedAt(i);
    if (local && !(at > local.t)) continue;
    entries.push({
      id: i._id,
      ms: i.state.timeOffset,
      season,
      episode,
      t: Number.isFinite(at) ? at : undefined,
    });
  }
  saveResumeBatch(entries);
}

/** Stores the place of one Stremio library entry under the id its title was opened with. */
export function takeStremioPlace(id: string, item: LibraryItem, isAnime: boolean): void {
  const st = item.state;
  if (!st?.timeOffset || st.timeOffset <= 0) return;
  const at = stoppedAt(item);
  if (!Number.isFinite(at) || isCwDismissed(item)) return;
  const movie = item.type === "movie";
  const se = movie ? null : episodeFromVideoId(st.video_id);
  const season = movie ? undefined : (st.season ?? se?.season);
  const episode = movie ? undefined : (st.episode ?? se?.episode);
  if (!movie && (isAnime || item.type !== "series" || !season || !episode)) return;
  if (adoptRemoteResume(id, st.timeOffset, at, season, episode) && import.meta.env?.DEV) {
    const what = movie ? `movie ${id}` : `series ${id} S${season}E${episode}`;
    console.info(`[stremio-resume] ${what}: synced ${st.timeOffset}ms from Stremio (at=${at})`);
  }
}
