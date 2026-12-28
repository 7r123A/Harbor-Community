import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { Meta } from "@/lib/cinemeta";
import { deriveBadge } from "@/lib/card-badges";
import { assemblePreviewData } from "@/lib/hover-preview/preview-data";
import { bpCardMarkText } from "@/views/big-picture/bp-card-marks";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

const title = (facts: Partial<Meta>): Meta => ({
  id: "tmdb:movie:999000111",
  type: "movie",
  name: "A title nobody gave a prize",
  ...facts,
});
const film = (releaseDate: string) => title({ releaseDate, releaseInfo: releaseDate.slice(0, 4) });
const today = (t: TestContext, day: string) =>
  t.mock.timers.enable({ apis: ["Date"], now: new Date(`${day}T12:00:00`) });
const isNew = (meta: Meta) => deriveBadge(meta)?.label === "New";

test("a film that came out in January is not new in December", (t) => {
  today(t, "2026-12-28");
  assert.equal(isNew(film("2026-01-09")), false);
  assert.equal(isNew(film("2026-12-18")), true);
});

test("a film of December is still new after New Year", (t) => {
  today(t, "2027-01-02");
  assert.equal(isNew(film("2026-12-18")), true);
});

test("a title is new from the day it comes out, for half a year", (t) => {
  today(t, "2026-12-28");
  assert.equal(isNew(film("2026-12-29")), false, "tomorrow");
  assert.equal(isNew(film("2026-12-28")), true, "today");
  assert.equal(isNew(film("2026-07-01")), true, "180 days ago");
  assert.equal(isNew(film("2026-06-30")), false, "181 days ago");
});

test("a new series of an add-on is new, whose year is written as a span", (t) => {
  today(t, "2026-12-28");
  const series = { id: "tt999000111", type: "series" as const, releaseInfo: "2026–" };
  assert.equal(isNew(title({ ...series, released: "2026-12-03T00:00:00.000Z" })), true);
  assert.equal(isNew(title({ ...series, released: "2026-02-03T00:00:00.000Z" })), false);
  assert.equal(isNew(title(series)), false, "nobody says when");
});

test("where only the year is known, the year decides", (t) => {
  today(t, "2026-12-28");
  assert.equal(isNew(title({ releaseInfo: "2026" })), true);
  assert.equal(isNew(title({ releaseInfo: "2025" })), false);
  assert.equal(isNew(title({ releaseInfo: "2026", releaseDate: "" })), true);
  assert.equal(isNew(title({})), false);
});

test("the preview, Big Picture's cards and its Anime page say the same", async (t) => {
  today(t, "2026-12-28");
  const words = (text: string) => text;
  const { BpAnimeHeroMeta } = evaluateModule(
    "src/views/big-picture/bp-anime-hero-meta.tsx",
    quietImports({
      "@/lib/card-badges": await import("@/lib/card-badges"),
      "@/lib/anime-awards": { findTopAward: () => null, parseAwardYear: () => null },
      "@/lib/mal-rating": { useMalScore: () => ({}) },
      "./bp-i18n": { useBpT: () => words },
    }),
  );
  await withDomPage(async (page) => {
    for (const [releaseDate, expected] of [
      ["2026-01-09", false],
      ["2026-12-18", true],
    ] as const) {
      const meta = film(releaseDate);
      assert.equal(assemblePreviewData(meta).data().chip === "New", expected, "the preview");
      assert.equal(bpCardMarkText(meta, true, false, words) === "New", expected, "the card");
      await page.render(<BpAnimeHeroMeta hero={meta} resume={null} />);
      const pill = page.document.querySelector("[data-bp-anime-pill-top]")?.textContent;
      assert.equal(pill === "New", expected, "the Anime page");
    }
  });
});

test("lists whose source sends the day pass it on", async (t) => {
  today(t, "2026-12-28");
  const january = { release_date: "2026-01-09", poster_path: "/a.jpg", title: "January", id: 1 };
  const { hydrateTraktItems } = evaluateModule(
    "src/lib/trakt/hydrate.ts",
    quietImports({
      "@/lib/providers/tmdb/tmdb-client": {
        get: async (_key: string, path: string) =>
          path.startsWith("tv/") ? { ...january, first_air_date: "2026-12-18" } : january,
      },
      "@/lib/providers/tmdb/tmdb-meta-mappers": {
        poster: (path: string) => path,
        back: () => undefined,
        rating: () => undefined,
        year: (day: string) => day.slice(0, 4),
      },
      "./to-meta": { traktItemToMeta: () => title({}) },
    }),
  );
  const [movie, show] = await hydrateTraktItems(
    [
      { type: "movie", ids: { tmdb: 1 } },
      { type: "show", ids: { tmdb: 2 } },
    ],
    "key",
  );
  assert.deepEqual([isNew(movie), isNew(show)], [false, true], "Trakt and Simkl");

  const { hydrateLibraryMeta } = evaluateModule(
    "src/views/library/hydrate-meta.ts",
    quietImports({
      "@/lib/settings/load": { loadStoredSettings: () => ({}) },
      "@/lib/providers/tmdb/tmdb-images": { tmdbLocalizedPoster: async () => undefined },
      "@/lib/safe-fetch": { safeFetch: async () => Response.json(january) },
    }),
  );
  assert.equal(isNew(await hydrateLibraryMeta("tmdb:movie:1", "movie", "key")), false, "Library");

  const attributes = { startDate: "2026-01-09", canonicalTitle: "January" };
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ data: [{ id: "7", attributes }] }),
  );
  const { kitsuSimilarByGenres } = await import("@/lib/providers/kitsu");
  const [anime] = await kitsuSimilarByGenres(["action"], 1);
  assert.equal(isNew(anime), false, "Kitsu");
});
