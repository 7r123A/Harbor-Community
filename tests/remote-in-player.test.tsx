import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { hookHarness } from "./helpers/hook-harness.ts";
import "./helpers/window-keys.tsx";

const { buildRemoteSnapshot, dispatchRemoteCommand, registerRemotePlayback } =
  await import("@/lib/remote/session");
const { asksBeforeBack } = await import("@/lib/remote/protocol");
const { setPlayerInteractionLocked } = await import("@/lib/player/interaction-lock");
const { ringSeeksFor } = await import("@/lib/remote/ring-seeks");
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

const nav = (key: "left" | "right" | "select" | "back") =>
  dispatchRemoteCommand({ action: "nav", key });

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

test("a locked player takes nothing from the ring or Back, but the phone's own buttons still work", async () => {
  play("f", { backSec: 5, forwardSec: 10 });
  // Sent for every press that reaches Harbor's navigation.
  let reached = 0;
  const onPress = () => (reached += 1);
  window.addEventListener("harbor:user-activity", onPress);
  try {
    setPlayerInteractionLocked(true);
    for (const key of ["right", "select", "back"] as const) await nav(key);
    assert.deepEqual([did, reached], [[], 0]);
    await dispatchRemoteCommand({ action: "togglePlayback" });
    assert.deepEqual(did, ["pause"]);
    setPlayerInteractionLocked(false);
    await nav("back");
    assert.equal(reached, 1);
  } finally {
    setPlayerInteractionLocked(false);
    window.removeEventListener("harbor:user-activity", onPress);
  }
});

test("the ring answers the question where to start, and does not play or seek behind it", async () => {
  const steps = { backSec: 5, forwardSec: 10 };
  const player = { ownsKeys: false, pendingResumeSec: null, ...steps };
  assert.deepEqual(ringSeeksFor(player), steps);
  assert.equal(ringSeeksFor({ ...player, ownsKeys: true }), null);
  const answer = document.createElement("button");
  let answered = 0;
  answer.onclick = () => (answered += 1);
  document.body.append(answer);
  try {
    answer.focus();
    // 0 is a question too.
    for (const pendingResumeSec of [0, 300]) {
      play("g", ringSeeksFor({ ...player, pendingResumeSec }));
      for (const key of ["left", "right", "select"] as const) await nav(key);
      assert.deepEqual(did, []);
    }
    assert.equal(answered, 2);
  } finally {
    answer.remove();
  }
});

test("a locked player lets no Search open over it", async () => {
  let opened = 0;
  const onSearch = () => (opened += 1);
  window.addEventListener("harbor:open-search", onSearch);
  try {
    setPlayerInteractionLocked(true);
    await dispatchRemoteCommand({ action: "openSearch" });
    assert.equal(opened, 0);
    setPlayerInteractionLocked(false);
    await dispatchRemoteCommand({ action: "openSearch" });
    assert.equal(opened, 1);
  } finally {
    setPlayerInteractionLocked(false);
    window.removeEventListener("harbor:open-search", onSearch);
  }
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
  let kid: object | null = null;
  const hotkey = hookHarness(
    "src/components/search/search-hotkey.tsx",
    "SearchHotkey",
    {
      "@/lib/hotkeys": {},
      "@/lib/big-picture": { isBigPictureActive: () => bigPicture },
      "@/lib/profiles": { useActiveKid: () => kid },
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
  // A child's page has no search.
  bigPicture = false;
  kid = {};
  hotkey.render();
  window.dispatchEvent(new Event("harbor:open-search"));
  assert.deepEqual(opened, [true]);
  hotkey.unmount();
});
