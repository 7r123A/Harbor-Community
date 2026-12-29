// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import type { IptvChannel, IptvPlaylist } from "../src/lib/iptv/types.ts";
import { classifyChannel } from "../src/lib/iptv/vod-classify.ts";
import { buildVodLibrary } from "../src/lib/iptv/vod.ts";

const channel: IptvChannel = {
  id: "fixture",
  tvgId: null,
  name: "",
  logo: null,
  group: null,
  url: "",
  catchupSource: null,
  durationSec: null,
  attrs: {},
};
const playlist: IptvPlaylist = {
  id: "p",
  name: "Fixture",
  url: "https://fixture.invalid/list.m3u",
  epgUrl: null,
  channels: [],
  fetchedAt: 0,
  groups: [],
};

const library = (kind: "movie" | "series", names: string[]) => {
  const channels = names.map((name, i) => ({
    ...channel,
    id: `fixture-${i}`,
    name,
    url: `https://fixture.invalid/${kind}/${i}.mkv`,
  }));
  return buildVodLibrary([{ ...playlist, channels }], new Map());
};

const scripts = {
  Arabic: ["الفيل الأزرق", "ولاد رزق", "كازابلانكا"],
  Cyrillic: ["Текст", "Холоп", "Лёд"],
  Chinese: ["流浪地球", "少年的你", "哪吒之魔童降世"],
  Greek: ["Ευτυχία", "Η Μπαλάντα", "Φαντασία"],
  "Hindi, where only the vowel signs differ": ["काल", "कील", "कूल"],
  "Thai, where only the tone marks differ": ["ขาว", "ข่าว", "ข้าว"],
  symbols: ["???", "!!!", "***"],
  "Latin, where only the number differs": ["Saga 1", "Saga 2", "Saga 3"],
};

for (const [script, titles] of Object.entries(scripts)) {
  test(`movies of one year stay apart: ${script}`, () => {
    const found = library(
      "movie",
      titles.map((title) => `${title} (2019)`),
    ).movies.map((m) => m.title);
    assert.deepEqual([...found].sort(), [...titles].sort());
  });

  test(`series stay apart and get their own id: ${script}`, () => {
    const { series } = library(
      "series",
      titles.flatMap((title) => [`${title} S01 E01`, `${title} S01 E02`]),
    );
    assert.deepEqual(series.map((s) => s.title).sort(), [...titles].sort());
    assert.deepEqual(
      series.map((s) => s.episodes.length),
      [2, 2, 2],
    );
    assert.equal(new Set(series.map((s) => s.id)).size, 3);
  });
}

const ids = (titles: string[]) =>
  Object.fromEntries(
    library(
      "series",
      titles.map((title) => `${title} S01 E01`),
    ).series.map((s) => [s.title, s.id.replace("vod:series:p:", "")]),
  );

test("a series keeps the id its saved progress is under", () => {
  assert.deepEqual(
    ids(["The Wire", "Am\u00e9lie", "\u00c9", "Naruto \u0646\u0627\u0631\u0648\u062a\u0648"]),
    {
      "The Wire": "the-wire",
      "Am\u00e9lie": "am-lie",
      "\u00c9": "\u00e9",
      "Naruto \u0646\u0627\u0631\u0648\u062a\u0648": "naruto",
    },
  );
});

test("series that shared an id are told apart the same way in any order", () => {
  const titles = ["Am\u00e9lie", "Am\u00e8lie", "am-lie"];
  const expected = {
    "Am\u00e9lie": "am\u00e9lie",
    "Am\u00e8lie": "am\u00e8lie",
    "am-lie": "am-lie",
  };
  assert.deepEqual(ids(titles), expected);
  assert.deepEqual(ids([...titles].reverse()), expected);
});

test("copies of one movie still count as one", () => {
  const copies = [
    ["EN - Joker (2019)", "4K - JOKER (2019)", "Joker. (2019) 1080p"],
    ["AR - ولاد رزق (2019)", "ولاد رزق (2019) 1080p"],
    ["Amélie (2001)", "Ame\u0301lie (2001)"],
  ];
  for (const names of copies) assert.equal(library("movie", names).movies.length, 1, names[0]);
});

test("the same title from another year is another movie", () => {
  assert.equal(library("movie", ["Дюна (1984)", "Дюна (2021)"]).movies.length, 2);
});

const numbers = (names: string[]) =>
  Object.fromEntries(
    library("series", names).series.map((s) => [
      s.title,
      s.episodes.map((e) => `${e.season}x${e.episode}`),
    ]),
  );

test("episodes numbered in words belong to one show, whatever the language", () => {
  for (const [names, show, expected] of [
    [["الدم المشروك الحلقة 1", "الدم المشروك - الحلقة ٢"], "الدم المشروك", ["1x1", "1x2"]],
    [
      ["باب الحارة الموسم الثاني الحلقة 1", "باب الحارة الجزء 3 الحلقة 1"],
      "باب الحارة",
      ["2x1", "3x1"],
    ],
    [["Кухня 1 сезон 2 серия", "Кухня Сезон 2 Серия 1"], "Кухня", ["1x2", "2x1"]],
    [["Ezel 1. Sezon 5. Bölüm", "Ezel Bölüm 6"], "Ezel", ["1x5", "1x6"]],
    [["Dark Staffel 2 Folge 3", "Dark Season 2 Episode 4"], "Dark", ["2x3", "2x4"]],
    [["Lupin Saison 1 Épisode 2", "Lupin S01 EP03"], "Lupin", ["1x2", "1x3"]],
    [["Elite Temporada 1 Capítulo 2", "Elite T1 E3"], "Elite", ["1x2", "1x3"]],
    [["名探偵コナン 第10話", "第11話 名探偵コナン"], "名探偵コナン", ["1x10", "1x11"]],
    [["오징어 게임 시즌 2 3화"], "오징어 게임", ["2x3"]],
    [["One Piece S01E1050", "One Piece Episode 1051"], "One Piece", ["1x1050", "1x1051"]],
  ] as const) {
    assert.deepEqual(numbers([...names]), { [show]: expected }, names[0]);
  }
});

test("no two episodes of a show share a number", () => {
  assert.deepEqual(numbers(["Show S01E00", "Show S01E01", "Show S01E02"]), {
    Show: ["1x0", "1x1", "1x2"],
  });
  assert.deepEqual(numbers(["Show", "Show S01E01", "Show S01E02"]), {
    Show: ["1x1", "1x2", "1x3"],
  });
  assert.deepEqual(numbers(["Show S01E01 1080p", "Show S01E01 4K", "Show S01E02"]), {
    Show: ["1x1", "1x2"],
  });
});

test("only another quality of an episode is a copy", () => {
  const listed = (files: [name: string, group?: string, url?: string][]) => {
    const channels = files.map(([name, group, url], i) => ({
      ...channel,
      id: `fixture-${i}`,
      name,
      group: group ?? null,
      url: url ?? `https://fixture.invalid/series/${i}.mkv`,
    }));
    const { series } = buildVodLibrary([{ ...playlist, channels }], new Map());
    return series.flatMap((s) => s.episodes).length;
  };
  for (const [first, second] of [
    ["Naruto S01E01 [SUB]", "Naruto S01E01 [DUB]"],
    ["EN - Show S01E01", "AR - Show S01E01"],
    ["🇬🇧 Show S01E01", "🇫🇷 Show S01E01"],
    ["Show S01E01 SUBBED 1080p", "Show S01E01 DUBBED 720p"],
    ["Show S01E01", "Show S01E01 MULTI"],
    ["Show الحلقة 1 مترجم", "Show الحلقة 1 مدبلج"],
  ])
    assert.equal(listed([[first!], [second!]]), 2, `${first} and ${second}`);
  assert.equal(
    listed([
      ["Naruto S01E01 HD", "Anime SUB"],
      ["Naruto S01E01 FHD", "Anime DUB"],
    ]),
    2,
  );
  assert.equal(listed([["Show S01E01"], ["Show S01E01"]]), 2, "one of the two links may be dead");
  for (const [first, second] of [
    ["Show S01E01 1080p", "Show S01E01 [4K] HEVC"],
    ["HD | Show S01E01", "FHD | Show S01E01"],
    ["EN - Show S01E01 WEB-DL", "EN - Show S01E01 BluRay x265"],
  ])
    assert.equal(listed([[first!], [second!]]), 1, `${first} and ${second}`);
  assert.equal(
    listed([
      ["Show S01E01", "Series HD"],
      ["Show S01E01", "Series 4K"],
    ]),
    1,
  );
  const link = "https://fixture.invalid/series/same.mkv";
  assert.equal(
    listed([
      ["Show S01E01", "New", link],
      ["Show S01E01", "Drama", link],
    ]),
    1,
  );
});

test("a group of films keeps its films", () => {
  for (const group of [
    "ドラマ",
    "드라마",
    "Serial Killers",
    "Serial-Killer",
    "Фильмы и сериалы",
    "Filmy i seriale",
    "أفلام و مسلسلات",
  ]) {
    const channels = ["Parasite (2019)", "Oldboy (2003)", "Show S01E01"].map((name, i) => ({
      ...channel,
      id: `fixture-${i}`,
      name,
      group,
      url: `https://fixture.invalid/files/${i}.mkv`,
    }));
    const found = buildVodLibrary([{ ...playlist, channels }], new Map());
    assert.deepEqual(
      [found.movies.map((m) => m.title), found.series.map((s) => s.title)],
      [["Oldboy", "Parasite"], ["Show"]],
      group,
    );
  }
});

test("episodes without a number follow the numbers in their addresses", () => {
  const names = ["Show - Ten", "Show - Two", "Show - Nine"];
  const { series } = buildVodLibrary(
    [
      {
        ...playlist,
        channels: names.map((name, i) => ({
          ...channel,
          id: name,
          name,
          url: `https://fixture.invalid/series/${[10, 2, 9][i]}.mkv`,
        })),
      },
    ],
    new Map(),
  );
  assert.deepEqual(
    series[0].episodes.map((e) => e.title),
    ["Show - Two", "Show - Nine", "Show - Ten"],
  );
});

test("a video file named or grouped as an episode is one, and a film is not", () => {
  const kind = (name: string, group: string, url = "https://fixture.invalid/file.mkv") =>
    classifyChannel({ ...channel, name, group, url });
  for (const [name, group] of [
    ["Breaking Bad S01E02", "Netflix"],
    ["الدم المشروك الحلقة 5", "رمضان"],
    ["Кухня 2 серия", "Kids"],
    ["Pilot", "مسلسلات عربية"],
    ["Pilot", "DİZİLER"],
    ["Pilot", "Сериалы"],
    ["Pilot", "Indian Serial"],
    ["Pilot", "Seriály"],
    ["パイロット 第1話", "ドラマ"],
    ["파일럿 1화", "드라마"],
  ]) {
    assert.equal(kind(name, group), "series", `${name} in ${group}`);
  }
  for (const [name, group] of [
    ["John Wick: Capítulo 4", "Acción"],
    ["Star Wars Episode 4", "Sci-Fi"],
    ["8x10 Tasveer", "Hindi"],
  ]) {
    assert.equal(kind(name, group), "movie", `${name} in ${group}`);
  }
  // Live channels often have no extension, so a group name alone says nothing there.
  assert.equal(kind("Канал", "Сериалы", "https://fixture.invalid/user/pass/1"), "live");
});
