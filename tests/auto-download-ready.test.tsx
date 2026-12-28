import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";

const { useReadyEpisodeNotices } = await import("@/lib/auto-download/ready");
const { closingWorkDone } = await import("@/lib/auto-download/closing-work");
const { downloadsSnapshot, enqueueDownload } = await import("@/lib/download/downloads-store");
const SHOW = { id: "tt0000002", type: "series", name: "A show" } as const;
const sent: { title: string; body: string; deepLink: string }[] = [];
const finish = new Map<string, () => void>();

const finished = () => downloadsSnapshot().every((item) => item.status === "done");

function Watcher() {
  useReadyEpisodeNotices();
  return null;
}

const settle = () => act(() => new Promise((done) => setTimeout(done, 50)));

test("an episode Harbor downloaded by itself says when it can be watched", async () => {
  // Drawn first: Harbor's settings do desktop work when they start inside the app.
  const view = await renderElement(<Watcher />);
  const callbacks: ((event: unknown) => void)[] = [];
  Object.assign(window, {
    __TAURI_OS_PLUGIN_INTERNALS__: { platform: "windows" },
    __TAURI_INTERNALS__: {
      transformCallback: (receive: (event: unknown) => void) => {
        callbacks.push(receive);
        return callbacks.length - 1;
      },
      unregisterCallback() {},
      invoke: async (command: string, args: Record<string, never>) => {
        if (command === "plugin:notification|is_permission_granted") return true;
        if (command === "send_clickable_notification") sent.push(args as never);
        if (command === "download_start")
          await new Promise<void>((done) =>
            finish.set(args.url, () => {
              const { id } = args.onEvent as { id: number };
              callbacks[id]({ index: 0, message: { kind: "done", received: 1 } });
              done();
            }),
          );
      },
    },
  });
  const start = (episode: number, auto: boolean) =>
    enqueueDownload({
      meta: SHOW,
      episode: { season: 1, episode, name: "A name that tells too much" } as never,
      url: `https://example.test/${episode}.mkv`,
      destinationPath: `/downloads/${episode}.mkv`,
      auto,
    });
  try {
    await act(async () => {
      await start(5, true);
      await start(6, false);
    });
    await settle();
    assert.deepEqual(sent, [], "nothing is finished yet");

    finish.forEach((done) => done());
    for (let i = 0; i < 100 && !finished(); i += 1) await act(() => new Promise(setImmediate));
    await act(() => closingWorkDone());
    assert.equal(sent.length, 1, "a Harbor that closes by itself waits for the notification");
    await settle();
    assert.equal(finish.size, 2);
    assert.deepEqual(
      sent.map(({ title, body, deepLink }) => ({ title, body, deepLink })),
      [
        {
          title: "A show",
          body: "S1E5 is ready to watch",
          deepLink: "harbor://detail/series/tt0000002",
        },
      ],
      "only the automatic one, once",
    );
  } finally {
    await view.unmount();
  }
});
