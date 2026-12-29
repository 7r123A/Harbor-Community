import assert from "node:assert/strict";
import test from "node:test";
import { hookHarness } from "./helpers/hook-harness.ts";
import { jumpTargets } from "../src/lib/player/jump-marks.ts";
import * as hotkeys from "../src/lib/hotkeys.ts";
import { slowSpeedToggleRate, stepPlaybackRate } from "../src/lib/seek-step.ts";

type Feedback = { icon: string; title: string; value: string };

function keyboard(
  params: Record<string, unknown>,
  settings: Record<string, unknown> = {},
  editorOpen = { value: false },
  saved: unknown[] = [],
) {
  const listeners: Array<(e: any) => void> = [];
  const window = {
    setTimeout: () => 0,
    clearTimeout() {},
    addEventListener: (type: string, fn: (e: any) => void) => {
      if (type === "keydown") listeners.push(fn);
    },
    removeEventListener() {},
  };
  const h = hookHarness(
    "src/views/player/hooks/use-keyboard-shortcuts.ts",
    "useKeyboardShortcuts",
    {
      "@/lib/player-prefs": { writePlayerPrefs: (...args: unknown[]) => saved.push(args) },
      "@/lib/player-volume": { writePlayerVolume() {} },
      "@/lib/hotkeys": {
        ...hotkeys,
        isPlayerHotkeyTarget: () => true,
        isTypingTarget: () => false,
      },
      "@/lib/platform": { isWindowsDesktop: () => true },
      "@/lib/player/rtx-video-policy": {
        isRtxHdrBlocked: () => false,
        isRtxVsrBlocked: () => false,
      },
      "@/lib/media-session": { mediaKeyGate: () => true },
      "@/lib/player/media-key-owner": { setVideoOwnsMediaKeys() {} },
      "@/lib/settings": {
        useSettings: () => ({ settings: { hotkeys: {}, ...settings }, update() {} }),
      },
      "@/lib/fullscreen-state": { isAnyFullscreen: async () => false, exitAnyFullscreen() {} },
      "@/lib/big-picture": { isBigPictureActive: () => false },
      "@/lib/player/leave-confirm": {
        getLeaveConfirm: () => ({ open: false }),
        openLeaveConfirm() {},
      },
      "@/lib/player/interaction-lock": { isPlayerInteractionLocked: () => false },
      "@/lib/player/hold-speed": { HOLD_SPEED_DELAY_MS: 300, holdSpeedRate: (r: number) => r * 2 },
      "@/lib/player/pause-trace": { tracePlayback() {} },
      "../player-utils": { round2: (n: number) => Math.round(n * 100) / 100 },
      "@/lib/seek-step": { slowSpeedToggleRate, stepPlaybackRate },
      "@/lib/sfx": { SFX: { volumeChange() {} } },
      "@/lib/together/chat-history-dismiss": { dismissChatHistory: () => false },
      "@/components/player/transport/transport-utils": { fmtTime: (s: number) => `${s}s` },
      "@/lib/i18n": { useT: () => (key: string) => key },
      "@/lib/subtitles/track-label": { subtitleTrackLanguageLabel: (t: any) => t.lang },
      "@/lib/player/jump-marks": {
        flashJumpMarks() {},
        jumpTargets,
      },
    },
    {
      window,
      document: {
        querySelector: (s: string) =>
          s === "[data-layout-editor]" && editorOpen.value ? {} : null,
      },
    },
  );
  const shown: Feedback[] = [];
  h.render({
    bridgeRef: { current: { capabilities: () => ({ engine: "mpv" }) } },
    snap: { status: "playing", rate: 1, volume: 1, muted: false, durationSec: 100, subDelaySec: 0 },
    setShowStats() {},
    setShowShortcuts() {},
    showShortcuts: false,
    cycleSubtitles: () => undefined,
    onOsd: (f: Feedback) => shown.push(f),
    ...params,
  });
  const press = (key: string, init: Record<string, unknown> = {}) =>
    listeners.forEach((fn) =>
      fn({
        key,
        code: "",
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        metaKey: false,
        repeat: false,
        target: null,
        preventDefault() {},
        ...init,
      }),
    );
  return { press, shown };
}

test("the failure dialog keeps button activation and silences player bindings", () => {
  for (const brokeOff of [true, false]) {
    const unexpected = () => assert.fail("the player took a key from the dialog");
    const keys = keyboard(
      { sourceError: { brokeOff }, toggleFullscreen: unexpected, setShowShortcuts: unexpected },
      { hotkeys: { playerFullscreen: "Enter", playerShortcuts: "k" } },
    );
    for (const key of ["Enter", " ", "k", "ArrowRight"])
      keys.press(key, { preventDefault: unexpected });
  }
});

test("the slow speed key goes back to the speed before it and saves nothing for the title", () => {
  const saved: unknown[] = [];
  const snap = { status: "playing", rate: 1.5, durationSec: 100 };
  const setRate = (rate: number) => (snap.rate = rate);
  const keys = keyboard(
    {
      metaId: "tt1",
      snap,
      bridgeRef: { current: { capabilities: () => ({ engine: "mpv" }), setRate } },
    },
    { halfSpeedRate: 0.5, hotkeys: { playerHalfSpeed: "h" } },
    undefined,
    saved,
  );
  keys.press("h");
  assert.equal(snap.rate, 0.5);
  keys.press("h");
  assert.equal(snap.rate, 1.5);
  assert.deepEqual(saved, []);
});

test("the speed keys fine tune the slow speed without saving it for the title", () => {
  const saved: unknown[] = [];
  const snap = { status: "playing", rate: 1.35, durationSec: 100 };
  const setRate = (rate: number) => (snap.rate = rate);
  const keys = keyboard(
    {
      metaId: "tt1",
      snap,
      bridgeRef: { current: { capabilities: () => ({ engine: "mpv" }), setRate } },
    },
    {
      halfSpeedRate: 0.5,
      speedUpStep: 0.05,
      speedDownStep: 0.05,
      hotkeys: { playerHalfSpeed: "h", playerSpeedUp: "u", playerSpeedDown: "j" },
    },
    undefined,
    saved,
  );
  for (const key of ["h", "u", "u", "j"]) keys.press(key);
  assert.equal(snap.rate, 0.55);
  assert.deepEqual(saved, []);
  keys.press("h");
  assert.equal(snap.rate, 1.35, "the slow speed key still leaves it");
  keys.press("u");
  assert.deepEqual(saved, [["tt1", { rate: 1.4 }]], "normal steps are saved again");

  keys.press("h");
  snap.rate = 2; // Picked in the menu meanwhile.
  keys.press("j");
  assert.deepEqual(saved.at(-1), ["tt1", { rate: 1.95 }]);
});

test("a title that opens at the slow speed leaves it for good", () => {
  const saved: unknown[] = [];
  const snap = { status: "playing", rate: 0.5, durationSec: 100 };
  const setRate = (rate: number) => (snap.rate = rate);
  const keys = keyboard(
    {
      metaId: "tt1",
      snap,
      bridgeRef: { current: { capabilities: () => ({ engine: "mpv" }), setRate } },
    },
    {
      halfSpeedRate: 0.5,
      speedUpStep: 0.25,
      speedDownStep: 0.25,
      hotkeys: { playerHalfSpeed: "h", playerSpeedUp: "u", playerSpeedDown: "j" },
    },
    undefined,
    saved,
  );
  keys.press("h");
  assert.equal(snap.rate, 1);
  assert.deepEqual(saved, [["tt1", { rate: 1 }]], "it does not open at 0.5 again");
  keys.press("u");
  assert.deepEqual(saved.at(-1), ["tt1", { rate: 1.25 }]);
  keys.press("h");
  keys.press("h");
  assert.equal(snap.rate, 1.25, "from here the key works as usual");
  assert.equal(saved.length, 2);
});

test("a speed passed during the slow speed is saved once the menu has ended it", () => {
  const saved: unknown[] = [];
  const snap = { status: "playing", rate: 1, durationSec: 100 };
  const setRate = (rate: number) => (snap.rate = rate);
  const keys = keyboard(
    {
      metaId: "tt1",
      snap,
      bridgeRef: { current: { capabilities: () => ({ engine: "mpv" }), setRate } },
    },
    {
      halfSpeedRate: 0.5,
      speedUpStep: 0.25,
      speedDownStep: 0.25,
      hotkeys: { playerHalfSpeed: "h", playerSpeedUp: "u", playerSpeedDown: "j" },
    },
    undefined,
    saved,
  );
  for (const key of ["h", "u"]) keys.press(key);
  assert.equal(snap.rate, 0.75);
  snap.rate = 1.25; // Picked in the menu.
  for (const key of ["j", "j", "j"]) keys.press(key);
  assert.equal(snap.rate, 0.5);
  assert.deepEqual(
    saved.map((entry: any) => entry[1].rate),
    [1, 0.75, 0.5],
  );
});

test("hiding pause and resume pop-ups keeps playback and other feedback working", () => {
  for (const status of ["playing", "paused"]) {
    let toggles = 0;
    const params = { snap: { status }, playPauseToggle: () => toggles++, onFrameStep() {} };
    const hidden = keyboard(params, { playerPlayPauseHud: false });
    hidden.press("MediaPlayPause");
    assert.equal(toggles, 1);
    assert.deepEqual(hidden.shown, []);
    hidden.press(">", { shiftKey: true });
    assert.equal(hidden.shown.length, 1);

    const visible = keyboard(params, { playerPlayPauseHud: true });
    visible.press("MediaPlayPause");
    assert.equal(visible.shown[0]?.icon, status === "playing" ? "pause" : "play");
  }
});

test("subtitle keys name the track they reached, or Off", () => {
  const order = [{ lang: "English" }, null];
  const k = keyboard({ cycleSubtitles: () => order.shift() });
  k.press("s");
  k.press("S", { shiftKey: true });
  assert.deepEqual(k.shown, [
    { icon: "subtitles", title: "Subtitles", value: "English" },
    { icon: "subtitles-off", title: "Subtitles", value: "Off" },
  ]);
});

test("frame steps, RTX toggles and the A-B loop keys confirm on screen", () => {
  const k = keyboard(
    { onFrameStep() {}, onLoopStart() {}, onLoopEnd() {}, onLoopClear() {} },
    { playerRtxHdr: false, playerRtxVsr: true },
  );
  k.press(">", { shiftKey: true });
  k.press("h", { ctrlKey: true });
  k.press("u", { ctrlKey: true });
  k.press("I", { shiftKey: true });
  k.press("O", { shiftKey: true });
  k.press("L", { shiftKey: true });
  assert.deepEqual(
    k.shown.map((f) => `${f.title}:${f.value}`),
    [
      "Next frame:",
      "RTX Video HDR:On",
      "RTX Video Super Resolution:Off",
      "A-B loop:Start set",
      "A-B loop:End set",
      "A-B loop:Off",
    ],
  );
});

test("number-key jumps name the position they reached", () => {
  const seeks: number[] = [];
  const k = keyboard({
    seekTo: (s: number) => seeks.push(s),
    snap: { status: "playing", rate: 1, volume: 1, muted: false, durationSec: 200, subDelaySec: 0 },
  });
  k.press("5", { code: "Digit5" });
  k.press("0", { code: "Digit0" });
  assert.deepEqual(seeks, [100, 0]);
  assert.deepEqual(k.shown, [
    { icon: "jump", title: "Position", value: "100s" },
    { icon: "jump", title: "Position", value: "0s" },
  ]);

  const unknown: number[] = [];
  const k2 = keyboard({
    seekTo: (s: number) => unknown.push(s),
    snap: { status: "playing", rate: 1, volume: 1, muted: false, durationSec: 0, subDelaySec: 0 },
  });
  k2.press("0", { code: "Digit0" });
  assert.deepEqual(unknown, [0]);
  assert.deepEqual(k2.shown, [{ icon: "start", title: "Position", value: "0s" }]);
});

test("download, cast and audio keys reach their actions, audio in both directions", () => {
  const calls: string[] = [];
  const k = keyboard({
    onDownload: () => calls.push("download"),
    onCast: () => calls.push("cast"),
    cycleAudio: (dir: number) => calls.push(`audio ${dir}`),
  });
  k.press("y");
  k.press("C", { shiftKey: true });
  k.press("d");
  k.press("D", { shiftKey: true });
  k.press("y", { repeat: true });
  assert.deepEqual(calls, ["download", "cast", "audio 1", "audio -1"]);
});

test("Ctrl+E opens the layout editor and player keys pause while it is open", () => {
  const editorOpen = { value: false };
  const calls: string[] = [];
  const k = keyboard(
    {
      onEditLayout: () => calls.push("edit"),
      onDownload: () => calls.push("download"),
    },
    {},
    editorOpen,
  );
  k.press("e", { ctrlKey: true });
  editorOpen.value = true;
  k.press("y");
  k.press("e", { ctrlKey: true });
  editorOpen.value = false;
  k.press("y");
  assert.deepEqual(calls, ["edit", "download"]);
});

test("nothing to cycle shows no card", () => {
  const k = keyboard({ cycleSubtitles: () => undefined });
  k.press("s");
  assert.deepEqual(k.shown, []);
});
