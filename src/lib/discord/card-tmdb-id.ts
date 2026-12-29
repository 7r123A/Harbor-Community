import type { Meta } from "@/lib/cinemeta";
import { kitsuToImdb } from "@/lib/providers/anime-mapping";
import { tmdbSearchTitle } from "@/lib/providers/tmdb/tmdb-catalogs";
import { tmdbIdFromImdb } from "@/lib/providers/tmdb/tmdb-imdb-resolve";

/** The TMDB id of the title on the card, from its IMDb id. An anime can be mapped to one. */
export async function cardTmdbId(
  key: string,
  meta: Pick<Meta, "id" | "type" | "name" | "releaseInfo">,
  imdbId: string | undefined,
): Promise<string | null> {
  const type = meta.type === "movie" ? "movie" : "series";
  const kitsu = /^kitsu:(\d+)/.exec(meta.id ?? "");
  const mapped = imdbId ?? (kitsu && (await kitsuToImdb(Number(kitsu[1])).catch(() => null)));
  const known = mapped ? await tmdbIdFromImdb(key, mapped, type) : null;
  if (known) return known;
  const title = (meta.name ?? "").trim();
  if (!kitsu || !title) return null;
  const year = /^\d{4}/.exec(meta.releaseInfo ?? "");
  const found = await tmdbSearchTitle(key, type, title, year ? Number(year[0]) : undefined);
  return found?.id ?? null;
}
