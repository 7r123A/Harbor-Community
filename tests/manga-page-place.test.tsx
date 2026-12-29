import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { evaluateModule, withDomPage, type DomPage } from "./helpers/module-dom";
import { scrollMemory, withEmptyParts } from "./helpers/scroll-page";

type Shown = { mangaId: string; onBack: () => void; onOpenManga: (id: string) => void };

async function mangaPages(page: DomPage) {
  const memory = scrollMemory(page.window);
  let openFromBrowse: (id: string) => void = () => {};
  let openFromAnilist: (item: { id: string; title: string }) => void = () => {};
  let picker: { name: string; select: (id: string) => void; close: () => void } | null = null;
  let shown: Shown | null = null;
  const { MangaView } = evaluateModule(
    "src/views/manga.tsx",
    withEmptyParts({
      "@/lib/i18n": { useT: () => (text: string) => text },
      "@/lib/settings": {
        useSettings: () => ({ settings: { mangaEnabled: true }, update() {} }),
      },
      "@/lib/profiles": { useProfiles: () => ({ activeId: "me" }) },
      "@/lib/view": {
        useView: () => ({ ...memory.view, topKind: "manga", setChromeHidden() {} }),
        useScrollMemory: memory.useScrollMemory,
      },
      "@/lib/manga/portable-title": { isPortableMangaId: () => false },
      "@/lib/manga/sources": {
        hasAnyMangaSource: () => true,
        subscribeMangaSources: () => () => {},
      },
      "@/lib/manga/api": { popularManga: async () => [] },
      "@/lib/manga-favorites": { useMangaFavorites: () => ({ items: new Map() }) },
      "@/lib/manga-lists": { mangaLists: { useLists: () => [] } },
      "@/components/lazy-mount": {
        LazyMount: ({ children }: { children: React.ReactNode }) => <>{children}</>,
      },
      "./manga/anilist-manga-rows": {
        AnilistMangaRows: ({
          onOpen,
        }: {
          onOpen: (item: { id: string; title: string }) => void;
        }) => {
          openFromAnilist = onOpen;
          return null;
        },
      },
      "@/views/collections/manga-match-picker": {
        MangaMatchPicker: ({
          name,
          onSelect,
          onClose,
        }: {
          name: string;
          onSelect: (id: string) => void;
          onClose: () => void;
        }) => {
          picker = { name, select: onSelect, close: onClose };
          return <p id="picker">{name}</p>;
        },
      },
      "@/lib/use-manga-context": { MangaContextNavigation: React.createContext(null) },
      "./manga/manga-hero": {
        MangaHero: ({ onOpen }: { onOpen: (id: string) => void }) => {
          openFromBrowse = onOpen;
          return null;
        },
      },
      "./manga/manga-detail": {
        MangaDetail: (props: Shown) => {
          shown = props;
          return <p id="manga">{props.mangaId}</p>;
        },
      },
    }),
  );
  await page.render(<MangaView />);
  return {
    ...memory,
    open: (id: string) => page.act(() => openFromBrowse(id)),
    openAnilist: (item: { id: string; title: string }) => page.act(() => openFromAnilist(item)),
    picker: () => picker,
    closePicker: () => page.act(() => picker!.close()),
    pick: (id: string) => page.act(() => picker!.select(id)),
    openRelated: (id: string) => page.act(() => shown!.onOpenManga(id)),
    back: () => page.act(() => shown!.onBack()),
    main: (id: string) => {
      const manga = page.document.querySelector("#manga")!;
      assert.equal(manga.textContent, id);
      return manga.closest("main")!;
    },
  };
}

test("a manga does not open at the place of the one before", () =>
  withDomPage(async (page) => {
    const manga = await mangaPages(page);
    await manga.open("one");
    manga.scrollTo(manga.main("one"), 1500);
    await manga.back();
    await manga.open("two");
    assert.equal(manga.main("two").scrollTop, 0);
  }));

test("each manga has its own place", () =>
  withDomPage(async (page) => {
    const manga = await mangaPages(page);
    await manga.open("one");
    manga.scrollTo(manga.main("one"), 1500);
    await manga.back();
    await manga.open("two");
    manga.scrollTo(manga.main("two"), 700);
    await manga.back();
    await manga.open("one");
    assert.equal(manga.main("one").scrollTop, 1500);
  }));

test("a manga opened from another manga begins at its top", () =>
  withDomPage(async (page) => {
    const manga = await mangaPages(page);
    await manga.open("one");
    manga.scrollTo(manga.main("one"), 1500);
    await manga.openRelated("two");
    assert.equal(manga.main("two").scrollTop, 0);
  }));

test("Your AniList opens the source picker and opens the chosen copy", () =>
  withDomPage(async (page) => {
    const manga = await mangaPages(page);
    await manga.openAnilist({ id: "anilist:1", title: "Vinland Saga" });
    assert.equal(manga.picker()?.name, "Vinland Saga");
    assert.equal(page.document.querySelector("#picker")?.textContent, "Vinland Saga");
    await manga.closePicker();
    assert.equal(page.document.querySelector("#picker"), null);
    await manga.openAnilist({ id: "anilist:1", title: "Vinland Saga" });
    await manga.pick("suwayomi:1~42");
    assert.equal(page.document.querySelector("#picker"), null);
    assert.equal(page.document.querySelector("#manga")?.textContent, "suwayomi:1~42");
  }));
