import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import type { ScoredStream } from "@/lib/streams/types";
import { act, draw, renderElement, source } from "./helpers/picker-dom.tsx";

const { enterBigPicture, exitBigPicture, getBigPictureState } = await import("@/lib/big-picture");
const { emitDeepLinkOpen, onDeepLinkOpen } = await import("@/lib/deep-link");
const { openPage, opensTitle } = await import("@/lib/streams/opens-page");
const { useBpTitleLinks } = await import("@/views/big-picture/use-bp-title-links");
const { BpStreamRow } = await import("@/views/big-picture/bp-stream-row");
const { StremioRow } = await import("@/views/play-picker/stremio-row");
const { pickAction } = await import("@/views/play-picker/pick-action-button");

const row = (externalUrl: string, more: Partial<ScoredStream> = {}) =>
  source("Overall", { infoHash: undefined, url: undefined, externalUrl, ...more });
const TITLE = "stremio:///detail/movie/tt0111161";

function opened(url: string) {
  const titles: unknown[] = [];
  const pages: string[] = [];
  const open = window.open;
  window.open = ((page: string) => void pages.push(page)) as typeof window.open;
  const stop = onDeepLinkOpen((title) => titles.push(title));
  const done = openPage(url);
  stop();
  window.open = open;
  return { done, titles, pages };
}

test("a link to a title opens inside Harbor, with its episode", () => {
  assert.deepEqual(opened(TITLE), {
    done: true,
    titles: [{ type: "movie", id: "tt0111161", videoId: undefined }],
    pages: [],
  });
  assert.deepEqual(opened("stremio:///detail/series/tt0903747/tt0903747%3A1%3A2").titles, [
    { type: "series", id: "tt0903747", videoId: "tt0903747:1:2" },
  ]);
});

test("a web page still opens in the browser", () => {
  for (const url of ["https://example.test/a", "https://web.stremio.com/#/detail/movie/tt0111161"])
    assert.deepEqual(opened(url), { done: true, titles: [], pages: [url] });
});

test("a link that leads nowhere opens nothing", () => {
  for (const url of [
    "stremio:///search?search=a",
    "stremio:///detail/movie/%E0%A4%A",
    "file:///c:/a",
  ])
    assert.deepEqual(opened(url), { done: false, titles: [], pages: [] });
});

test("only an entry without a file counts as a link to a title", () => {
  assert.equal(opensTitle(row(TITLE)), true);
  assert.equal(opensTitle(row("https://example.test/a")), false);
  assert.equal(opensTitle(row(TITLE, { infoHash: "a".repeat(40) })), false);
});

async function name(element: React.ReactNode, selector: string) {
  const view = await renderElement(element);
  try {
    return document.querySelector(selector)!.getAttribute("aria-label");
  } finally {
    await view.unmount();
  }
}

test("the rows say what a tap does", async () => {
  for (const [url, words] of [
    [TITLE, "View details"],
    ["https://example.test/a", "Open in browser"],
  ]) {
    const stream = row(url);
    assert.equal(
      await name(
        <StremioRow stream={stream} failed={false} addonLogo={null} onPlay={() => {}} />,
        "button[data-tv-line-main]",
      ),
      words,
    );
    assert.match(
      (await name(
        <BpStreamRow
          stream={stream}
          logo={null}
          cachedOn={null}
          cached={false}
          isAnime={false}
          isCurrent={false}
          remembered={false}
          resolving={false}
          failed={false}
          hostMatch={null}
          showName="A film"
          onPick={() => undefined}
        />,
        "button",
      ))!,
      new RegExp(`^${words} `),
    );
    assert.equal(pickAction(stream, [], false).pageLabel, words);
  }
});

test("Big Picture opens the title itself and closes the source list, also for the same title", async () => {
  let closed = 0;
  const close = () => void (closed += 1);
  function Shell({ shown }: { shown: boolean }) {
    useBpTitleLinks(shown, close);
    return null;
  }
  const link = { type: "movie", id: "tt0111161" };
  enterBigPicture();
  let view = await draw(<Shell shown />);
  await act(() => emitDeepLinkOpen(link));
  await act(() => emitDeepLinkOpen(link));
  await act(() => emitDeepLinkOpen({ type: "person", id: "5" }));
  assert.equal(closed, 2);
  assert.deepEqual(getBigPictureState().stack.slice(1), [
    { kind: "detail", metaId: "movie:tt0111161" },
  ]);
  await view.unmount();
  view = await draw(<Shell shown={false} />);
  await act(() => emitDeepLinkOpen(link));
  assert.equal(closed, 2);
  await view.unmount();
  exitBigPicture();
});
