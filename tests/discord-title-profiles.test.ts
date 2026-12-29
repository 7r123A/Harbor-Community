import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import "./_localstorage-stub.ts";
import * as titleProfiles from "../src/lib/discord/title-profiles.ts";
import { fill, rpcText } from "../src/lib/discord/phrases.ts";
import { LANGUAGES } from "../src/lib/i18n/languages.ts";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

const { PROFILE_DEFAULTS, profileFor } = titleProfiles;

type Profile = titleProfiles.DiscordTitleProfile;

const profile = (entry: Partial<Profile> & { name: string }): Profile => {
  const id = entry.id ?? entry.ids?.[0] ?? `name:${entry.name}`;
  return { ...PROFILE_DEFAULTS, id, ids: [id], hidden: true, ...entry };
};

const match = (
  entry: Profile,
  card: { metaId?: string; imdbUrl?: string; tmdbUrl?: string },
  name: string,
  image?: string,
) => profileFor([entry], titleProfiles.cardTitleIds(card), name, image) === entry;

test("a site's shared poster folder never ties two titles together", () => {
  for (const [mine, other, ids] of [
    [
      "https://media.kitsu.app/anime/poster_images/7442/large.jpg",
      "https://media.kitsu.app/anime/poster_images/1/large.jpg",
      ["kitsu:7442", "tt0213338"],
    ],
    [
      "https://cdn.myanimelist.net/images/anime/10/47347.jpg",
      "https://cdn.myanimelist.net/images/anime/4/19644.jpg",
      ["mal:16498", "tt0213338"],
    ],
    [
      "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/b1.jpg",
      "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/b2.jpg",
      ["anilist:16498", "tt0213338"],
    ],
    [
      "https://addon.example.org/poster?id=1",
      "https://addon.example.org/poster?id=2",
      ["tt2560140", "kitsu:1"],
    ],
  ] as const) {
    const entry = profile({ id: ids[0], name: "Attack on Titan", poster: mine });
    assert.equal(match(entry, { metaId: ids[1] }, "Cowboy Bebop", other), false, other);
    assert.equal(match(entry, { metaId: ids[1] }, "進撃の巨人", mine), true, mine);
  }
});

test("another size of the stored poster still finds its title", () => {
  for (const [stored, shown] of [
    ["https://image.tmdb.org/t/p/w500/aBc.jpg", "https://image.tmdb.org/t/p/original/aBc.jpg"],
    [
      "https://image.tmdb.org/t/p/w600_and_h900_bestv2/aBc.jpg",
      "https://image.tmdb.org/t/p/w300/aBc.jpg",
    ],
    [
      "https://media.kitsu.io/anime/poster_images/7442/large.jpg?1597604210",
      "https://media.kitsu.app/anime/poster_images/7442/small.jpg",
    ],
  ]) {
    const entry = profile({ id: "tt2560140", name: "Attack on Titan", poster: stored });
    assert.equal(match(entry, { metaId: "kitsu:7442" }, "進撃の巨人", shown), true, shown);
  }
});

test("a placeholder poster does not tie two titles of one catalogue together", () => {
  const poster = "https://cdn.myanimelist.net/images/qm_50.gif";
  const entry = profile({ id: "mal:1", name: "One", poster });
  assert.equal(match(entry, { metaId: "mal:2" }, "Two", poster), false);
});

test("a title opened from another catalogue is known by the ids of its site links", () => {
  const byImdb = profile({ id: "tt0903747", name: "Breaking Bad" });
  const byTmdb = profile({ id: "tmdb:tv:1396", name: "Breaking Bad" });
  const card = {
    metaId: "tmdb:tv:1396",
    imdbUrl: "https://www.imdb.com/title/tt0903747/",
    tmdbUrl: "https://www.themoviedb.org/tv/1396",
  };
  assert.equal(match(byImdb, card, "بريكنغ باد"), true);
  assert.equal(match(byTmdb, { ...card, metaId: "tt0903747:1:2" }, "بريكنغ باد"), true);
  // A film and a show can share a TMDB number.
  const film = profile({ id: "tmdb:movie:1396", name: "Mirror" });
  assert.equal(match(film, card, "بريكنغ باد"), false);
});

test("two titles with one name stay apart when a site link names another id", () => {
  const entry = profile({ id: "tt1160419", name: "Dune" });
  assert.equal(match(entry, { metaId: "tmdb:movie:841" }, "Dune"), true);
  const old = { metaId: "tmdb:movie:841", imdbUrl: "https://www.imdb.com/title/tt0087182/" };
  assert.equal(match(entry, old, "Dune"), false);
});

test("every card language has its own words for seasons, kinds and runtimes", () => {
  for (const { code } of LANGUAGES) {
    const text = rpcText(code);
    const label = fill(text.seasonEpisode, { s: 7, e: 12 });
    assert.match(label, /7.*12/, code);
    assert.match(fill(text.minutes, { n: 90 }), /90/, code);
    assert.ok(text.movie && text.series && text.movie !== text.series, code);
    if (code !== "en") assert.notEqual(label, fill(rpcText("en").seasonEpisode, { s: 7, e: 12 }));
  }
});

type Settings = Record<string, unknown> & { discordTitleProfiles: Profile[] };

/** Opens "Add a title" in the settings, picks a kind, searches and presses a result. */
async function addTitle(settings: Settings, kind: string, pick: string) {
  let shown: string[] = [];
  const { PrivacyTab } = evaluateModule(
    "src/views/settings/advanced-panel/privacy-tab.tsx",
    quietImports({
      "@/lib/platform": { usesAndroidMpv: () => false },
      "@/lib/i18n": { useT: () => (text: string) => text },
      "@/lib/i18n/languages": { LANGUAGES },
      "@/lib/settings": {
        useSettings: () => ({
          settings,
          update: (patch: object) => Object.assign(settings, patch),
        }),
      },
      "@/lib/view": { useView: () => ({ meta: null, picker: null }) },
      "@/lib/discord/account-link": { useDiscordCardOn: () => true, useHarborAuthor: () => null },
      "@/lib/discord/title-profiles": titleProfiles,
      "../player-panel/internals": { isTauri: true },
      "../kit": { SettingRow: ({ children }: React.PropsWithChildren) => children },
      "../shared": {
        Section: ({ children }: React.PropsWithChildren) => children,
        ToggleRow: () => null,
        Segmented: () => null,
      },
      "@/components/modal-shell": {
        ModalShell: ({ children }: React.PropsWithChildren) => children,
        useModalExit: (close: () => void) => ({ closing: false, close }),
      },
      "@/lib/search": {
        searchCinemeta: async () => ({
          movies: [{ id: "tt0116282", name: "Fargo", type: "movie" }],
          series: [{ id: "tt2802850", name: "Fargo (show)", type: "series" }],
        }),
        searchAnime: async () => [{ kitsuId: 7442, malId: 16498, name: "Attack on Titan" }],
      },
    }),
  );
  await withDomPage(async ({ document, render, act }) => {
    const button = (label: string) =>
      [...document.querySelectorAll("button")].find((node) => node.textContent?.includes(label));
    await render(React.createElement(PrivacyTab));
    await act(() => button("Add a title")!.click());
    await act(() => button(kind)!.click());
    const input = document.querySelector("input")!;
    const props = Object.entries(input).find(([key]) => key.startsWith("__reactProps$"))![1];
    await act(() => props.onChange({ target: { value: "fargo" } }));
    for (let i = 0; i < 40 && !document.querySelector("button.group"); i += 1) {
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    }
    const hits = [...document.querySelectorAll<HTMLButtonElement>("button.group")];
    shown = hits.map((hit) => hit.querySelector("p")!.textContent!);
    await act(() => hits[shown.indexOf(pick)]!.click());
  });
  return shown;
}

const globalCard = (): Settings => ({
  discordTitleProfilesEnabled: true,
  discordTitleProfiles: [],
  discordShowWhenPaused: false,
  discordShowPoster: false,
  discordShowDescription: false,
  discordShowLinkButton: false,
  discordShowEpisodeLinkButton: true,
  discordShowTimestamp: false,
  discordShowWebsiteButton: false,
  discordShowWishlist: false,
  discordLinkSite: "simkl",
});

test("a new title profile keeps what the global card hides", async () => {
  const settings = globalCard();
  await addTitle(settings, "All", "Fargo");
  const [added] = settings.discordTitleProfiles;
  assert.equal(added.id, "tt0116282");
  assert.deepEqual(
    [added.hidden, added.showWhenPaused, added.showPoster, added.showTitleLink],
    [false, false, false, false],
  );
  assert.deepEqual(
    [added.showEpisodeLink, added.showTimestamp, added.showWebsiteButton, added.linkSite],
    [true, false, false, "simkl"],
  );
});

test("the kind buttons narrow the title search", async () => {
  assert.deepEqual(await addTitle(globalCard(), "Movie", "Fargo"), ["Fargo"]);
  assert.deepEqual(await addTitle(globalCard(), "TV show", "Fargo (show)"), ["Fargo (show)"]);
});

test("adding an anime that a profile knows by another id does not make a second one", async () => {
  const settings = globalCard();
  settings.discordTitleProfiles = [profile({ id: "mal:16498", name: "Shingeki no Kyojin" })];
  await addTitle(settings, "Anime", "Attack on Titan");
  assert.deepEqual(
    settings.discordTitleProfiles.map((entry) => entry.id),
    ["mal:16498"],
  );
});
