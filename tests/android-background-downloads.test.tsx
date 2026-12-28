import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { act, FILM, renderElement } from "./helpers/picker-dom.tsx";

const { DvrProvider } = await import("@/lib/dvr/provider");
const { trackTransfer } = await import("@/lib/download/active-transfers");
const { cancelDownload, enqueueDownload, pauseDownload, resumeDownload } =
  await import("@/lib/download/downloads-store");

type Request = { action: string; serving: boolean; recording: boolean; downloading: boolean };
const asked: Request[] = [];
const cancels = new Map<string, () => void>();

/** Android's side of the app: it notes what the background service is asked for. */
function becomePhone() {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { userAgent: "Mozilla/5.0 (Linux; Android 16; Pixel 9) Mobile", language: "en" },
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
/** Draws its content later: Harbor's settings do desktop work when they start inside the app. */
function Later({ children }: { children: React.ReactNode }) {
  const [on, setOn] = React.useState(false);
  show = () => setOn(true);
  return on ? children : null;
}

const film = (n: number) =>
  enqueueDownload({
    meta: FILM,
    url: `https://example.test/${n}.mkv`,
    destinationPath: `/downloads/${n}.mkv`,
  });

test("a running download keeps the phone's background service, a paused one does not", async () => {
  let draws = 0;
  function Page() {
    draws += 1;
    return null;
  }
  const view = await renderElement(
    <Later>
      <DvrProvider>
        <Page />
      </DvrProvider>
    </Later>,
  );
  const now = () => asked.at(-1);
  try {
    becomePhone();
    await act(() => show());
    assert.equal(now()?.action, "background");
    assert.equal(now()?.downloading, false);

    let first = "";
    let second = "";
    await act(async () => {
      first = await film(1);
    });
    // "Run in the background" is off here: it covers remote access and recordings.
    assert.deepEqual([now()?.downloading, now()?.serving, now()?.recording], [true, false, false]);

    const calls = asked.length;
    await act(async () => {
      second = await film(2);
    });
    await act(() => cancelDownload(first));
    assert.equal(asked.length, calls, "one of two downloads ended, the service stays as it is");

    await act(() => pauseDownload(second));
    assert.equal(now()?.downloading, false);
    await act(() => resumeDownload(second));
    assert.equal(now()?.downloading, true);
    await act(() => cancelDownload(second));
    assert.equal(now()?.downloading, false);

    let end = () => {};
    await act(() => void trackTransfer(new Promise<void>((done) => (end = done))));
    assert.equal(now()?.downloading, true, "an album, or a season that looks for a source");
    const before = asked.length;
    await act(() => void document.dispatchEvent(new window.Event("visibilitychange")));
    assert.equal(asked.length, before + 1, "Android may have ended the service meanwhile");
    await act(async () => end());
    assert.equal(now()?.downloading, false);
    assert.equal(draws, 1, "the app below is not drawn again for a download");
  } finally {
    await view.unmount();
  }
});
