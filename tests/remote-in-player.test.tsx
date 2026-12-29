import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { hookHarness } from "./helpers/hook-harness.ts";
import "./helpers/window-keys.tsx";

const { buildRemoteSnapshot, dispatchRemoteCommand, registerRemotePlayback } =
  await import("@/lib/remote/session");
const { asksBeforeBack } = await import("@/lib/remote/protocol");
const { setPlaybackClock } = await import("@/lib/player/playback-clock");

let did: string[] = [];

function play(url: string, ringSeeks: { backSec: number; forwardSec: number } | null) {
  did = [];
  registerRemotePlayback({
    bridge: {
      seek: (sec: number) => did.push(`seek ${sec}`),
      pause: () => did.push("pause"),
      play: async () => void did.push("play"),
    },
    snap: { status: "playing", durationSec: 600, positionSec: 100, volume: 1, muted: false },
    src: { url, meta: { id: "tt1", type: "movie", name: "Film" } },
    castDevice: null,
    ringSeeks,
  } as never);
  setPlaybackClock(100, 0);
}

const nav = (key: "left" | "right" | "select") => dispatchRemoteCommand({ action: "nav", key });

function menu() {
  const el = document.createElement("div");
  el.setAttribute("role", "menu");
  el.style.position = "fixed";
  document.body.append(el);
  return el;
}

afterEach(() => {
  document.querySelectorAll('[role="menu"]').forEach((el) => el.remove());
  registerRemotePlayback(null);
});

test("the ring seeks and pauses in a player without a highlight", async () => {
  play("a", { backSec: 5, forwardSec: 10 });
  await nav("right");
  await nav("right");
  await nav("left");
  await nav("select");
  assert.deepEqual(did, ["seek 110", "seek 120", "seek 115", "pause"]);
});

test("the ring stays inside the film", async () => {
  play("b", { backSec: 200, forwardSec: 900 });
  await nav("left");
  await nav("right");
  assert.deepEqual(did, ["seek 0", "seek 600"]);
});

test("the ring leaves the film alone under a menu and in a player with a highlight", async () => {
  play("c", { backSec: 5, forwardSec: 10 });
  menu();
  await nav("right");
  assert.deepEqual(did, []);
  document.querySelector('[role="menu"]')!.remove();
  play("d", null);
  await nav("right");
  assert.deepEqual(did, []);
});

test("the phone only asks when Back would end the film", () => {
  play("e", null);
  assert.equal(asksBeforeBack(buildRemoteSnapshot()), true);
  menu();
  assert.equal(asksBeforeBack(buildRemoteSnapshot()), false);
  const { backCloses: _, ...older } = buildRemoteSnapshot();
  assert.equal(asksBeforeBack(older), true);
});

test("Search on the display opens Search", () => {
  const opened: boolean[] = [];
  let bigPicture = false;
  const hotkey = hookHarness(
    "src/components/search/search-hotkey.tsx",
    "SearchHotkey",
    {
      "@/lib/hotkeys": {},
      "@/lib/big-picture": { isBigPictureActive: () => bigPicture },
      "@/lib/search-context": {
        useSearchActions: () => ({ setOpen: (v: boolean) => opened.push(v) }),
      },
      "@/lib/settings": { useSettings: () => ({ settings: {} }) },
    },
    { window },
  );
  hotkey.render();
  window.dispatchEvent(new Event("harbor:open-search"));
  assert.deepEqual(opened, [true]);
  bigPicture = true;
  window.dispatchEvent(new Event("harbor:open-search"));
  assert.deepEqual(opened, [true]);
  hotkey.unmount();
});
