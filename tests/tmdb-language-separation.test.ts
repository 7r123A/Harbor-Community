// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readFileSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { createElement } from "react";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

const clientSource = readFileSync(
  new URL("../src/lib/providers/tmdb/tmdb-client.ts", import.meta.url),
  "utf8",
);
const detailsSource = readFileSync(
  new URL("../src/lib/providers/tmdb/tmdb-details.ts", import.meta.url),
  "utf8",
);
const imagesSource = readFileSync(
  new URL("../src/lib/providers/tmdb/tmdb-images.ts", import.meta.url),
  "utf8",
);

test("TMDB metadata requests never fall back to the artwork language", () => {
  assert.match(clientSource, /const lang = effectiveTmdbLanguage\(\);/);
  assert.doesNotMatch(clientSource, /imageRequestLang/);
  assert.match(clientSource, /if \(lang && !params\.language\)/);
});

test("TMDB artwork requests keep their independent language preference", () => {
  assert.match(detailsSource, /include_image_language: imageLangParam\(\)/);
  assert.match(imagesSource, /include_image_language: imageLangParam\(originalLang\)/);
});

test("IMDb-based catalogs resolve through TMDB before selecting localized posters", async () => {
  // TMDB lists this IMDb id both as a film and as a series.
  const ids: Record<string, string> = { movie: "tmdb:movie:1", series: "tmdb:tv:2" };
  const { useLocalizedPoster } = evaluateModule(
    "src/components/poster.tsx",
    quietImports({
      "@/lib/settings": { useSettings: () => ({ settings: { tmdbKey: "key" } }) },
      "@/lib/providers/tmdb/tmdb-image-lang": { shouldLocalizePosters: () => true },
      "@/lib/providers/tmdb/tmdb-imdb-resolve": {
        tmdbIdFromImdb: async (_key: string, imdbId: string, type: string) =>
          imdbId === "tt1" ? ids[type] : null,
      },
      "@/lib/providers/tmdb/tmdb-images": {
        tmdbLocalizedPoster: async (_key: string, id: string) => `poster of ${id}`,
      },
    }),
  );
  const Poster = ({ id, type }: { id: string; type: "movie" | "series" }) =>
    useLocalizedPoster(id, type).url ?? "none";
  await withDomPage(async ({ document, render }) => {
    for (const [id, type, shown] of [
      ["tt1", "series", "poster of tmdb:tv:2"],
      ["tt1", "movie", "poster of tmdb:movie:1"],
      ["tmdb:tv:3", "series", "poster of tmdb:tv:3"],
      ["kitsu:4", "series", "none"],
    ] as const) {
      await render(createElement(Poster, { id, type }));
      assert.equal(document.body.textContent, shown, `${id} as ${type}`);
    }
  });
});
