import assert from "node:assert/strict";
import test, { mock } from "node:test";
import * as React from "react";
import { act, FILM, renderElement } from "./helpers/picker-dom.tsx";

const { DvrProvider } = await import("@/lib/dvr/provider");
const { bytesCame, trackTransfer } = await import("@/lib/download/active-transfers");
const {
  cancelDownload,
  downloadById,
  enqueueDownload,
  enqueueManagedDownload,
  pauseDownload,
  resumeDownload,
} = await import("@/lib/download/downloads-store");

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
let questions = 0;
let allowed = false;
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
        if (command === "plugin:notification|is_permission_granted") return allowed;
        if (command === "plugin:notification|request_permission") {
          questions += 1;
          allowed = true;
        }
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

/** The settings load as on a computer: only the part under test is on a phone. */
async function phone() {
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  const view = await renderElement(
    <Later>
      <DvrProvider>{null}</DvrProvider>
    </Later>,
  );
  becomePhone();
  await act(() => show());
  return view;
}

test("the first download asks once whether Harbor may show notifications", async () => {
  localStorage.removeItem("harbor.download-notice.asked");
  questions = 0;
  allowed = false;
  const view = await phone();
  let one = "";
  let two = "";
  try {
    assert.equal(questions, 0, "not before there is a download");
    await act(async () => {
      one = await film(31);
    });
    await act(() => new Promise((done) => setTimeout(done, 20)));
    assert.equal(questions, 1);
    assert.ok(asked.filter((a) => a.downloading).length > 1, "shown at once after a yes");
    await act(() => cancelDownload(one));
    allowed = false;
    await act(async () => {
      two = await film(32);
    });
    await act(() => new Promise((done) => setTimeout(done, 20)));
    assert.equal(questions, 1, "a no is a no");
  } finally {
    cancelDownload(one);
    cancelDownload(two);
    await view.unmount();
  }
});

test("bytes that come in keep the phone awake, a download that hangs does not", async () => {
  const view = await phone();
  let end = () => {};
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 3_600_000 });
  try {
    await act(() => void trackTransfer(new Promise<void>((done) => (end = done))));
    await act(() => bytesCame());
    let calls = asked.length;
    await act(() => bytesCame());
    assert.equal(asked.length, calls, "not for every piece");
    mock.timers.tick(5 * 60_000);
    assert.equal(asked.length, calls, "nothing came in");
    await act(() => bytesCame());
    assert.equal(asked.length, calls + 1);
    calls = asked.length;
  } finally {
    mock.timers.reset();
    await act(async () => end());
    await view.unmount();
  }
});

test("the download notification says what runs and its buttons work", async () => {
  const view = await phone();
  try {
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
    assert.deepEqual(buttons(now().paused), ["resume", "cancel-paused"]);

    await press("resume");
    assert.deepEqual([now().downloading, now().paused], [true, null]);
    assert.equal(downloadById(old)?.status, "paused", "it was not paused from here");

    await press("cancel");
    assert.equal(downloadById(first)?.status, "downloading", "one tap may be a slip");
    assert.equal(now().download?.actions.at(-1)?.label, "Confirm cancellation");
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

test("only what is still paused from the notification counts as that", async () => {
  const view = await phone();
  const settled = () => act(() => new Promise((done) => setTimeout(done, 1100)));
  let one = "";
  let two = "";
  try {
    await act(async () => {
      one = await film(11);
    });
    await press("pause");
    assert.deepEqual(buttons(now().paused), ["resume", "cancel-paused"]);
    await act(() => resumeDownload(one));
    await act(() => pauseDownload(one));
    await settled();
    assert.equal(now().paused, null, "this time it was paused in Harbor");

    await act(() => resumeDownload(one));
    await press("pause");
    await act(async () => {
      two = await film(12);
    });
    await settled();
    assert.equal(now().paused, null);
    await press("cancel");
    await press("cancel");
    assert.deepEqual(
      [one, two].map((id) => downloadById(id)?.status),
      ["paused", "canceled"],
      "the notification only showed the one that ran",
    );
    await settled();
    assert.equal(now().paused?.title, "A film");
    await press("dismiss");
    assert.equal(now().paused, null, "swiped away");
    assert.equal(downloadById(one)?.status, "paused");
  } finally {
    cancelDownload(one);
    await view.unmount();
  }
});

test("Pause stays when only some of the downloads can pause", async () => {
  const view = await phone();
  let one = "";
  let book = "";
  try {
    await act(async () => {
      one = await film(21);
      book = enqueueManagedDownload({
        metaId: "book:1",
        title: "A book",
        path: "/downloads/book.epub",
        format: "epub",
        run: () => new Promise(() => {}),
      });
    });
    await act(() => new Promise((done) => setTimeout(done, 1100)));
    assert.deepEqual(buttons(now().download), ["pause", "cancel"]);
    await press("pause");
    await act(() => new Promise((done) => setTimeout(done, 1100)));
    assert.equal(downloadById(one)?.status, "paused");
    assert.equal(now().download?.title, "A book");
    assert.deepEqual(buttons(now().download), ["cancel"]);
  } finally {
    cancelDownload(one);
    cancelDownload(book);
    await view.unmount();
  }
});
