import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import type { ScoredStream } from "@/lib/streams/types";
import { act, renderElement, source } from "./helpers/picker-dom.tsx";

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
    return { name: button.getAttribute("aria-label"), picked };
  } finally {
    await view.unmount();
  }
}

test("a row that only opens a web page offers no download", async () => {
  assert.deepEqual(await mainButton(page, true), { name: "Open in browser", picked: 1 });
});

test("a row that only opens a web page offers no playback", async () => {
  assert.deepEqual(await mainButton(page, false), { name: "Open in browser", picked: 1 });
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
