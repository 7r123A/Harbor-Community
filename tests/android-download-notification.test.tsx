import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { act, FILM, renderElement } from "./helpers/picker-dom.tsx";

const { DvrProvider } = await import("@/lib/dvr/provider");
const { trackTransfer } = await import("@/lib/download/active-transfers");
const { cancelDownload, downloadById, enqueueDownload, pauseDownload } =
  await import("@/lib/download/downloads-store");

type Notice = {
  title: string;
  text: string;
  progress: number | null;
  actions: { id: string; label: string }[];
};
type Request = {
  downloading: boolean;
  download: Notice | null;
  paused: Notice | null;
};
const asked: Request[] = [];
const cancels = new Map<string, () => void>();

function becomePhone() {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      userAgent: "Mozilla/5.0 (Linux; Android 16; Pixel 9) Mobile",
      language: "en",
    },
  });
  let callback = 0;
  Object.assign(window, {
    __TAURI_OS_PLUGIN_INTERNALS__: { platform: "android" },
    __TAURI_INTERNALS__: {
      transformCallback: () => ++callback,
      unregisterCallback() {},
      invoke: async (command: string, args: Record<string, never>) => {
        if (command === "android_system") asked.push(args.request);
        if (command === "download_cancel") cancels.get(args.id)?.();
        if (command === "download_start") {
          await new Promise<void>((_, stop) =>
            cancels.set(args.id, () =>
              stop(Object.assign(new Error("canceled"), { name: "AbortError" })),
            ),
          );
        }
      },
    },
  });
}

let show: () => void;
function Later({ children }: { children: React.ReactNode }) {
  const [on, setOn] = React.useState(false);
  show = () => setOn(true);
  return on ? children : null;
}

const film = (n: number) =>
  enqueueDownload({
    meta: FILM,
    url: `https://example.test/n${n}.mkv`,
    destinationPath: `/downloads/n${n}.mkv`,
  });
const now = () => asked.at(-1)!;
const buttons = (notice: Notice | null) => notice?.actions.map((a) => a.id);
const press = (id: string) =>
  act(async () => {
    window.dispatchEvent(new window.CustomEvent("harbor:download-control", { detail: id }));
    await new Promise((done) => setTimeout(done, 20));
  });

test("the download notification says what runs and its buttons work", async () => {
  const view = await renderElement(
    <Later>
      <DvrProvider>{null}</DvrProvider>
    </Later>,
  );
  try {
    becomePhone();
    await act(() => show());
    assert.equal(now().download, null);

    let first = "";
    let second = "";
    let old = "";
    await act(async () => {
      old = await film(0);
    });
    await act(() => pauseDownload(old));
    assert.equal(now().paused, null, "paused in Harbor itself: no notification for it");

    await act(async () => {
      first = await film(1);
    });
    assert.equal(now().download?.title, "A film");
    assert.equal(now().download?.progress, null, "the size is not known yet");
    assert.deepEqual(buttons(now().download), ["pause", "cancel"]);

    await act(async () => {
      second = await film(2);
    });
    await act(() => new Promise((done) => setTimeout(done, 1100)));
    assert.equal(now().download?.title, "2 downloading");

    await press("pause");
    assert.deepEqual([now().downloading, now().download], [false, null]);
    assert.equal(now().paused?.title, "A film (2)");
    assert.deepEqual(buttons(now().paused), ["resume", "cancel"]);

    await press("resume");
    assert.deepEqual([now().downloading, now().paused], [true, null]);
    assert.equal(downloadById(old)?.status, "paused", "it was not paused from here");

    await press("cancel");
    assert.deepEqual(
      [first, second, old].map((id) => downloadById(id)?.status),
      ["canceled", "canceled", "paused"],
    );
    assert.deepEqual([now().downloading, now().download, now().paused], [false, null, null]);

    // A season that still looks for episodes would start new downloads right after a pause.
    const stop = new AbortController();
    await act(
      () =>
        void trackTransfer(
          new Promise<void>((done) => stop.signal.addEventListener("abort", () => done())),
          () => stop.abort(),
        ),
    );
    assert.deepEqual(buttons(now().download), ["cancel"]);
    await press("cancel");
    assert.equal(stop.signal.aborted, true);
    assert.equal(now().downloading, false);

    let end = () => {};
    await act(() => void trackTransfer(new Promise<void>((done) => (end = done))));
    assert.deepEqual(buttons(now().download), [], "music has no way to stop from here");
    await act(async () => end());
    cancelDownload(old);
  } finally {
    await view.unmount();
  }
});
