import { injectHostNav } from "@/lib/remote/inject-host-nav";
import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { closeTopBackLayer } from "@/lib/back-layer";
import { makeSafeTauriUnlisten } from "@/lib/tauri-unlisten";
import { playsInHarbor } from "@/lib/player/docked-navigation";
import { useSettings } from "@/lib/settings";
import { useView } from "@/lib/view";
import { dispatchTvNav } from "@/lib/keyboard-navigation";
import { navigateBigPicture } from "./big-picture-nav";
import { isGamepadCaptured } from "./capture";
import { actingButton, confirmButton, detectLayout } from "./layout";
import { gamepadPointerActive, setGamepadPointer } from "./pointer";
import { stickDirection } from "./stick";
import { noteGamepadInHand, publishGamepads } from "./store";
import { resetLiveGamepad, setLiveAxis, setLiveButton, setLiveSelect } from "./live";
import { startWebGamepadSource } from "./web-source";
import type { GamepadEventPayload, GamepadInfo, GpAxis, GpButton } from "./protocol";
import {
  NAV_BUTTON,
  NAV_REPEATABLE,
  PLAYER_AXIS,
  PLAYER_BUTTON,
  PLAYER_HELD,
  PLAYER_REPEATABLE,
  playerKey,
  type Dir,
  type NavAction,
  type PlayerKey,
} from "./mapping";

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const CONTROLLER_ACTIVITY = "harbor:controller-activity";
/** B with the controller's own keyboard open. The keyboard closes, the page stays. */
export const CLOSE_CONTROLLER_KEYBOARD = "harbor:controller-keyboard-close";
const DPAD: Record<Dir, GpButton> = { up: "dup", down: "ddown", left: "dleft", right: "dright" };
const NAV_WHEN_CONTROLS_UP = new Set<GpButton>(["dup", "ddown", "dleft", "dright", "south"]);

function controlsUp(): boolean {
  return (
    typeof document !== "undefined" &&
    document.documentElement.hasAttribute("data-player-chrome-visible")
  );
}

export function press(type: "keydown" | "keyup", key: PlayerKey): boolean {
  return window.dispatchEvent(new KeyboardEvent(type, { ...key, bubbles: true, cancelable: true }));
}

function tap(key: PlayerKey): boolean {
  const unhandled = press("keydown", key);
  press("keyup", key);
  return unhandled;
}

const ESCAPE: PlayerKey = {
  key: "Escape",
  code: "Escape",
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
};

/** While its keyboard is open the pad belongs to it. X and Y type there, see GamepadRunner. */
function keyboardNav(dir: NavAction): boolean {
  const root = document.querySelector<HTMLElement>("[data-controller-keyboard]");
  if (!root) return false;
  if (dir === "back") window.dispatchEvent(new Event(CLOSE_CONTROLLER_KEYBOARD));
  // The pointer presses the key under it itself (GamepadRunner).
  if (dir === "select" && !gamepadPointerActive() && root.contains(document.activeElement))
    (document.activeElement as HTMLElement).click();
  if (dir !== "up" && dir !== "down" && dir !== "left" && dir !== "right") return true;
  const keys = [...root.querySelectorAll<HTMLButtonElement>("button:not([disabled])")];
  const current = root.contains(document.activeElement)
    ? (document.activeElement as HTMLButtonElement)
    : null;
  if (!current) {
    keys[0]?.focus({ preventScroll: true });
    return true;
  }
  const a = current.getBoundingClientRect(),
    ax = a.left + a.width / 2,
    ay = a.top + a.height / 2;
  let candidates = keys
    .filter((key) => key !== current)
    .map((key) => {
      const b = key.getBoundingClientRect(),
        dx = b.left + b.width / 2 - ax,
        dy = b.top + b.height / 2 - ay;
      const valid =
        dir === "left" ? dx < 0 : dir === "right" ? dx > 0 : dir === "up" ? dy < 0 : dy > 0;
      const primary = dir === "left" || dir === "right" ? Math.abs(dx) : Math.abs(dy);
      const cross = dir === "left" || dir === "right" ? Math.abs(dy) : Math.abs(dx);
      return { key, valid, primary, cross };
    })
    .filter((x) => x.valid);
  if (dir === "left" || dir === "right") {
    const sameRow = candidates.filter((x) => x.cross < a.height / 2);
    if (sameRow.length) candidates = sameRow;
  }
  const next = candidates.sort((x, y) => x.primary + x.cross * 2 - y.primary - y.cross * 2)[0];
  next?.key.focus({ preventScroll: true });
  return true;
}

/** A field the page has no keyboard for. The controller's own opens on it, so Enter must not. */
function onPlainField(): boolean {
  const el = document.activeElement;
  return (
    (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) &&
    !["checkbox", "radio", "range", "button", "submit"].includes(el.type) &&
    !el.hasAttribute("data-controller-keyboard-managed")
  );
}

let nativePads: GamepadInfo[] = [];
let webPads: GamepadInfo[] = [];

const allPads = () => [...nativePads, ...webPads];

function publishMerged(): void {
  publishGamepads(allPads());
}

function seedList(): void {
  void invoke<GamepadInfo[]>("gamepad_list")
    .then((list) => {
      nativePads = list ?? [];
      publishMerged();
    })
    .catch(() => {});
}

export function useGamepad(): void {
  const { settings } = useSettings();
  const { player } = useView();
  const enabled = settings.controllerSupportEnabled;
  const backgroundInput = settings.controllerBackgroundInput;

  useEffect(() => {
    void invoke("gamepad_set_background_input", { allowed: backgroundInput }).catch(() => {});
  }, [backgroundInput]);

  const cfgRef = useRef({
    deadzone: settings.controllerDeadzone,
    repeatMs: settings.controllerRepeatMs,
    initialDelayMs: settings.controllerInitialDelayMs,
    confirm: settings.controllerConfirm,
    hotkeys: settings.hotkeys,
  });
  cfgRef.current = {
    deadzone: settings.controllerDeadzone,
    repeatMs: settings.controllerRepeatMs,
    initialDelayMs: settings.controllerInitialDelayMs,
    confirm: settings.controllerConfirm,
    hotkeys: settings.hotkeys,
  };

  const playerRef = useRef(false);
  playerRef.current = playsInHarbor(player);

  const backgroundInputRef = useRef(backgroundInput);
  backgroundInputRef.current = backgroundInput;

  useEffect(() => {
    if (!isTauri || !enabled) return;

    const repeats = new Map<string, { delay: number | null; interval: number | null }>();
    const stick = { x: 0, y: 0, dir: null as Dir | null };
    let volume: "neg" | "pos" | null = null;
    const heldKeys = new Map<GpButton, PlayerKey>();
    // What each button that is down was taken for, by pad and place. Letting it go ends just that,
    // whatever has been connected or set since.
    const acting = new Map<string, GpButton>();

    const stopRepeat = (id: string) => {
      const r = repeats.get(id);
      if (!r) return;
      if (r.delay != null) window.clearTimeout(r.delay);
      if (r.interval != null) window.clearInterval(r.interval);
      repeats.delete(id);
    };
    // fire is told whether this is the first press or the autorepeat, because a
    // synthetic keydown that always claimed repeat:false made a held stick
    // indistinguishable from a burst of taps downstream.
    const startRepeat = (id: string, fire: (repeat: boolean) => void) => {
      stopRepeat(id);
      fire(false);
      const r: { delay: number | null; interval: number | null } = { delay: null, interval: null };
      r.delay = window.setTimeout(
        () => {
          r.delay = null;
          r.interval = window.setInterval(() => fire(true), Math.max(40, cfgRef.current.repeatMs));
        },
        Math.max(0, cfgRef.current.initialDelayMs),
      );
      repeats.set(id, r);
    };
    const stopAll = () => {
      for (const id of repeats.keys()) stopRepeat(id);
      for (const key of heldKeys.values()) press("keyup", key);
      heldKeys.clear();
      acting.clear();
      setLiveSelect(false);
      Object.assign(stick, { x: 0, y: 0, dir: null });
      volume = null;
    };
    // A release is never reported once Harbor loses focus or the controller is gone.
    const onBlur = () => {
      if (backgroundInputRef.current) return;
      stopAll();
      resetLiveGamepad();
    };
    window.addEventListener("blur", onBlur);

    const contentOverlayOpen = () =>
      !!document.querySelector("[data-harbor-context-layer],[data-harbor-image-viewer]");
    /** The film has the pad, apart from what its own controls on screen take. */
    const inFilm = (button: GpButton) =>
      playerRef.current &&
      !contentOverlayOpen() &&
      !(controlsUp() && NAV_WHEN_CONTROLS_UP.has(button));

    const navigate = (nav: NavAction, repeat: boolean) => {
      if (nav === "up" || nav === "down" || nav === "left" || nav === "right")
        setGamepadPointer(false);
      if (keyboardNav(nav)) return;
      // The pointer clicks what lies under it (GamepadRunner). Doing it here as well pressed the
      // same button twice, which turned every switch on and off again.
      if (nav === "select" && gamepadPointerActive()) return;
      const layer = contentOverlayOpen();
      if (layer || (nav === "select" && onPlainField()) || !navigateBigPicture(nav, repeat)) {
        // Big Picture closes its own layers, so Back goes to it as the phone remote's does.
        if (nav === "back" && !layer) injectHostNav("back");
        else if (nav !== "jump") dispatchTvNav(nav, repeat);
      }
      document.activeElement?.dispatchEvent(
        new CustomEvent("harbor-controller-focus", { bubbles: true }),
      );
    };

    const fireButton = (button: GpButton, repeat = false) => {
      if (isGamepadCaptured()) return;
      if (playerRef.current && !contentOverlayOpen())
        window.dispatchEvent(new Event(CONTROLLER_ACTIVITY));
      if (!inFilm(button)) {
        const nav = NAV_BUTTON[button];
        if (nav) navigate(nav, repeat);
        return;
      }
      if (button === "south" && gamepadPointerActive()) return;
      const id = PLAYER_BUTTON[button];
      const key = id && playerKey(id, cfgRef.current.hotkeys ?? {});
      if (button === "east") {
        // Windows and menus close on Escape whatever key the user gave to leaving the film, and
        // not each of them says that it took the press.
        const leave = () => key && tap(key);
        if (key?.key === "Escape") tap(ESCAPE);
        else if (!closeTopBackLayer(leave) && tap(ESCAPE)) leave();
      } else if (key && PLAYER_HELD.has(button)) {
        heldKeys.set(button, key);
        press("keydown", key);
      } else if (key) tap(key);
    };

    /** The button that selects differs between makes, so it goes by the pad that was pressed. */
    const actsAs = (pad: number, physical: GpButton) => {
      const names = allPads().filter(({ id }) => id === pad);
      const layout = detectLayout(names.map(({ name }) => name));
      return actingButton(physical, confirmButton(cfgRef.current.confirm, layout));
    };

    const onButton = (pad: number, physical: GpButton, pressed: boolean) => {
      const place = `${pad}:${physical}`;
      const button = pressed ? actsAs(pad, physical) : acting.get(place);
      if (!button) return;
      if (pressed) {
        acting.set(place, button);
        noteGamepadInHand(pad);
      } else acting.delete(place);
      if (button === "south") setLiveSelect(pressed);
      if (!pressed) {
        stopRepeat(`btn:${button}`);
        const key = heldKeys.get(button);
        heldKeys.delete(button);
        if (key) press("keyup", key);
        return;
      }
      const repeatable = (inFilm(button) ? PLAYER_REPEATABLE : NAV_REPEATABLE).has(button);
      if (repeatable) startRepeat(`btn:${button}`, (r) => fireButton(button, r));
      else fireButton(button);
    };

    // The left stick is a second D-pad, in the pages and in a film.
    const onLeftStick = (axis: "lx" | "ly", value: number) => {
      stick[axis === "lx" ? "x" : "y"] = value;
      const deadzone = Math.max(0.05, cfgRef.current.deadzone);
      const dir = stickDirection(stick.x, stick.y, deadzone, stick.dir);
      if (dir === stick.dir) return;
      stick.dir = dir;
      stopRepeat("stick");
      if (dir) startRepeat("stick", (r) => fireButton(DPAD[dir], r));
    };

    const onAxis = (axis: GpAxis, value: number) => {
      if (axis === "lx" || axis === "ly") return onLeftStick(axis, value);
      const keys = PLAYER_AXIS[axis];
      if (!keys) return;
      const reach = Math.max(0.05, cfgRef.current.deadzone) * (volume ? 0.7 : 1);
      const dir = value <= -reach ? "neg" : value >= reach ? "pos" : null;
      if (dir === volume) return;
      volume = dir;
      stopRepeat("volume");
      if (dir)
        startRepeat("volume", () => {
          if (isGamepadCaptured() || !playerRef.current || contentOverlayOpen()) return;
          window.dispatchEvent(new Event(CONTROLLER_ACTIVITY));
          const key = playerKey(keys[dir], cfgRef.current.hotkeys ?? {});
          if (key) tap(key);
        });
    };

    let unlisten: (() => void) | undefined;
    let cancelled = false;

    void invoke("gamepad_set_enabled", { enabled: true }).catch(() => {});
    seedList();

    void listen<GamepadEventPayload>("gamepad://event", (event) => {
      const p = event.payload;
      switch (p.kind) {
        case "connected":
          seedList();
          break;
        case "disconnected":
          stopAll();
          resetLiveGamepad();
          seedList();
          break;
        case "button":
          setLiveButton(p.button, p.pressed);
          onButton(p.id, p.button, p.pressed);
          break;
        case "axis":
          setLiveAxis(p.axis, p.value);
          onAxis(p.axis, p.value);
          break;
      }
    }).then((raw) => {
      const safe = makeSafeTauriUnlisten(raw);
      if (cancelled) safe();
      else unlisten = safe;
    });

    const stopWebSource = startWebGamepadSource({
      onButton: (button, isPressed, pad) => {
        setLiveButton(button, isPressed);
        onButton(pad, button, isPressed);
      },
      onAxis: (axis, value) => {
        setLiveAxis(axis, value);
        onAxis(axis, value);
      },
      onPads: (pads) => {
        // Another pad in the same place, as when a handheld changes its controller mode, counts too.
        if (webPads.some((old) => !pads.some((pad) => pad.id === old.id && pad.name === old.name)))
          stopAll();
        webPads = pads;
        publishMerged();
      },
      inputAllowed: () => backgroundInputRef.current || document.hasFocus(),
    });

    return () => {
      cancelled = true;
      stopAll();
      window.removeEventListener("blur", onBlur);
      stopWebSource();
      webPads = [];
      resetLiveGamepad();
      unlisten?.();
      void invoke("gamepad_set_enabled", { enabled: false }).catch(() => {});
    };
  }, [enabled]);
}
