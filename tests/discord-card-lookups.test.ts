import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule } from "./helpers/module-dom.ts";

type Requests = string[];

function episodeInfo(asked: Requests, answer: (path: string) => unknown) {
  const load = async (path: string) => {
    asked.push(path);
    return answer(path);
  };
  return evaluateModule("src/lib/discord/episode-info.ts", {
    "@/lib/cache": {
      lruGet: (map: Map<string, unknown>, key: string) => map.get(key),
      lruSet: (map: Map<string, unknown>, key: string, value: unknown) => map.set(key, value),
    },
    "@/lib/providers/tmdb/tmdb-client": { get: (_key: string, path: string) => load(path) },
    "@/lib/providers/tmdb/tmdb-image-rungs": { tmdbStillUrl: () => null },
    "@/lib/simkl/client": { simklRequest: load },
  }) as typeof import("../src/lib/discord/episode-info.ts");
}

test("a failed episode lookup is asked again instead of staying empty", async () => {
  const asked: Requests = [];
  let online = false;
  const { tmdbEpisodeSiteInfo, simklEpisodeSiteInfo } = episodeInfo(asked, (path) => {
    if (!online && path.startsWith("tv/")) return null;
    if (!online) throw new Error("offline");
    if (path.startsWith("/search")) return [{ ids: { simkl: 5 } }];
    if (path.startsWith("/tv/")) return [{ season: 1, episode: 2, ratings: { simkl: 8 } }];
    return { vote_average: 9 };
  });
  assert.deepEqual(await tmdbEpisodeSiteInfo("key", "tmdb:tv:7", 1, 2), {});
  assert.deepEqual(await simklEpisodeSiteInfo("tt7", 1, 2), {});
  online = true;
  assert.equal((await tmdbEpisodeSiteInfo("key", "tmdb:tv:7", 1, 2)).rating, 9);
  assert.equal((await simklEpisodeSiteInfo("tt7", 1, 2)).rating, 8);
});

test("the episodes of a show share one SIMKL answer", async () => {
  const asked: Requests = [];
  const { simklEpisodeSiteInfo } = episodeInfo(asked, (path) =>
    path.startsWith("/search")
      ? [{ ids: { simkl: 5 } }]
      : [1, 2, 3].map((episode) => ({ season: 1, episode, ratings: { simkl: 5 + episode } })),
  );
  const ratings = [];
  for (const episode of [1, 2, 3])
    ratings.push((await simklEpisodeSiteInfo("tt7", 1, episode)).rating);
  assert.deepEqual(ratings, [6, 7, 8]);
  assert.equal(asked.length, 2);
});

test("an anime card takes its TMDB id from the title's IMDb id before trusting a name", async () => {
  const searched: string[] = [];
  const known: Record<string, string> = {
    tt2560140: "tmdb:tv:1429",
    tt5311514: "tmdb:movie:372058",
  };
  const { cardTmdbId } = evaluateModule("src/lib/discord/card-tmdb-id.ts", {
    "@/lib/providers/anime-mapping": {
      kitsuToImdb: async (id: number) => (id === 7442 ? "tt2560140" : null),
    },
    "@/lib/providers/tmdb/tmdb-imdb-resolve": {
      tmdbIdFromImdb: async (_key: string, id: string) => known[id] ?? null,
    },
    "@/lib/providers/tmdb/tmdb-catalogs": {
      tmdbSearchTitle: async (_key: string, type: string, name: string, year?: number) => {
        searched.push(`${type}:${name}:${year}`);
        return { id: type === "movie" ? "tmdb:movie:1" : "tmdb:tv:1" };
      },
    },
  }) as typeof import("../src/lib/discord/card-tmdb-id.ts");
  const title = (id: string, type: "movie" | "series", name: string) => ({
    id,
    type,
    name,
    releaseInfo: "2016",
  });
  const show = title("kitsu:7442", "series", "Shingeki no Kyojin");
  assert.equal(await cardTmdbId("key", show, undefined), "tmdb:tv:1429");
  const film = title("mal:32281", "movie", "Kimi no Na wa.");
  assert.equal(await cardTmdbId("key", film, "tt5311514"), "tmdb:movie:372058");
  assert.deepEqual(searched, []);
  // Without a mapping the name decides, and a film is looked for among films.
  const unmapped = title("kitsu:1", "movie", "Koe no Katachi");
  assert.equal(await cardTmdbId("key", unmapped, undefined), "tmdb:movie:1");
  assert.deepEqual(searched, ["movie:Koe no Katachi:2016"]);
});
