import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import type { ScoredStream } from "@/lib/streams/types";
import { act, FILM, renderElement, source } from "./helpers/picker-dom.tsx";

const { resolveStream } = await import("@/lib/streams/resolve");
const { BpStreamRow } = await import("@/views/big-picture/bp-stream-row");
const { usePickHandler } = await import("@/views/play-picker/use-pick-handler");
const { StremioRow } = await import("@/views/play-picker/stremio-row");

let show: () => void;
/** Draws its content later: Harbor's settings do desktop work when they start inside the app. */
function Later({ children }: { children: React.ReactNode }) {
  const [on, setOn] = React.useState(false);
  show = () => setOn(true);
  return on ? children : null;
}

const PAGE = "https://example.test/ratings";
const page = source("Overall", { infoHash: undefined, url: undefined, externalUrl: PAGE });
const torrentAndPage = source("A.Film.2008.1080p.mkv", { externalUrl: PAGE });

/** The name of the row's main button, and how often a click on it reached the picker. */
async function mainButton(stream: ScoredStream, download: boolean) {
  let picked = 0;
  const view = await renderElement(
    <Later>
      <StremioRow
        stream={stream}
        failed={false}
        addonLogo={null}
        onPlay={() => {
          picked += 1;
        }}
        download={download}
      />
    </Later>,
  );
  try {
    await act(() => show());
    const button = document.querySelector<HTMLButtonElement>("button[data-tv-line-main]");
    assert.ok(button);
    await act(() => button.click());
    return { name: button.getAttribute("aria-label"), picked, text: button.textContent };
  } finally {
    await view.unmount();
  }
}

test("a row that only opens a web page offers no download", async () => {
  const name = "Open in browser";
  assert.deepEqual(await mainButton(page, true), { name, picked: 1, text: name });
});

test("a row that only opens a web page offers no playback", async () => {
  assert.deepEqual(await mainButton(page, false), { name: "Open in browser", picked: 1, text: "" });
});

test("a row with a file behind it keeps its button, also when it links to a page", async () => {
  const file = "A.Film.2008.1080p.mkv";
  const rows = [
    source(file),
    source(file, { externalUrl: PAGE }),
    source(file, { infoHash: undefined, url: "https://example.test/a.mkv", externalUrl: PAGE }),
  ];
  for (const row of rows) {
    assert.equal((await mainButton(row, true)).name, "Download");
    assert.equal((await mainButton(row, false)).name, "Play");
  }
});

test("a row that only opens a web page carries no marks of a video", async () => {
  const marked = async (stream: ScoredStream) => {
    const view = await renderElement(
      <Later>
        <StremioRow stream={stream} failed={false} addonLogo={null} onPlay={() => {}} />
      </Later>,
    );
    try {
      await act(() => show());
      return !!document.querySelector(".flex-wrap");
    } finally {
      await view.unmount();
    }
  };
  const film = { name: "Rate Me 1080p", title: "Rate Me 1080p", edition: "Extended" };
  assert.equal(await marked({ ...torrentAndPage, ...film }), true);
  assert.equal(await marked({ ...page, ...film }), false);
});

/** What a tap on a row leads to: pages in the browser, or a video. */
async function tap(stream: ScoredStream, intent: "play" | "download" = "play") {
  const pages: string[] = [];
  const resolving: unknown[] = [];
  const errors: unknown[] = [];
  const nothing = () => {};
  let pick!: ReturnType<typeof usePickHandler>;
  function Picker() {
    pick = usePickHandler({
      meta: FILM,
      debrids: [],
      isCached: () => false,
      seasonLock: false,
      p2pAutoConsent: false,
      streamMode: "both",
      inSession: false,
      canInvite: false,
      inviteSentRef: React.useRef(null),
      sendInvite: nothing,
      claimHost: nothing,
      openPlayer: nothing,
      intent,
      autoActive: false,
      autoAttemptIdx: 0,
      autoCandidatesLength: 0,
      autoFiredRef: React.useRef(false),
      setAutoAttemptIdx: nothing,
      setAutoExhausted: nothing,
      setFailedStreams: nothing,
      setResolveError: (error) => void (error && errors.push(error)),
      setResolving: (now) => void (now && resolving.push(now)),
    });
    return null;
  }
  const open = window.open;
  window.open = ((url: string) => void pages.push(url)) as typeof window.open;
  const view = await renderElement(<Picker />);
  try {
    await act(() => pick.onPlay(stream));
    const video = pick.p2pConfirm !== null || resolving.length > 0;
    return { pages, video, ...(!video && errors.length ? { errors: errors.length } : {}) };
  } finally {
    await act(() => pick.abortResolve());
    await view.unmount();
    window.open = open;
  }
}

test("a torrent that also links to a page plays and downloads", async () => {
  for (const intent of ["play", "download"] as const)
    assert.deepEqual(await tap(torrentAndPage, intent), { pages: [], video: true });
});

test("a link that Harbor cannot open says so", async () => {
  const search = source("Overall", {
    infoHash: undefined,
    url: undefined,
    externalUrl: "stremio:///search?search=a",
  });
  assert.deepEqual(await tap(search), { pages: [], video: false, errors: 1 });
});

test("a row with only a page opens the page", async () => {
  assert.deepEqual(await tap(page), { pages: [PAGE], video: false });
});

test("a torrent that also links to a page is not refused as a page", async () => {
  const signal = new AbortController().signal;
  const code = async (stream: ScoredStream) => {
    const result = await resolveStream(stream, [], signal, true, false, undefined, false, false);
    return result.ok ? "ok" : result.code;
  };
  assert.equal(await code(torrentAndPage), "no-debrid-configured");
  assert.equal(await code(page), "external-url-only");
});

/** What the Big Picture row is called, and the icon at its end. */
async function tvRow(stream: ScoredStream, download: boolean) {
  const view = await renderElement(
    <Later>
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
        download={download}
        onPick={() => undefined}
      />
    </Later>,
  );
  try {
    await act(() => show());
    const name = document.querySelector("button")!.getAttribute("aria-label")!;
    const icon = [...document.querySelectorAll("button svg")].at(-1)!.getAttribute("class") ?? "";
    return { name, leaves: icon.includes("external-link") };
  } finally {
    await view.unmount();
  }
}

test("a Big Picture row with only a link does not offer a video", async () => {
  for (const download of [false, true]) {
    const link = await tvRow(page, download);
    assert.match(link.name, /^Open in browser /);
    assert.ok(link.leaves);
    const film = await tvRow(torrentAndPage, download);
    assert.match(film.name, download ? /^Download / : /^Play /);
    assert.ok(!film.leaves);
  }
});
