import type { GamepadInfo, GpAxis, GpButton } from "./protocol";

const STANDARD_BUTTONS: (GpButton | null)[] = [
  "south",
  "east",
  "west",
  "north",
  "lb",
  "rb",
  "lt",
  "rt",
  "back",
  "start",
  "lstick",
  "rstick",
  "dup",
  "ddown",
  "dleft",
  "dright",
  "guide",
];

const STANDARD_AXES: (GpAxis | null)[] = ["lx", "ly", "rx", "ry"];

const PRESS_THRESHOLD = 0.5;
/** The smallest deadzone the settings offer. A stick at rest trembles below it. */
const REST = 0.05;
const WEB_ID_BASE = 1000;

/** A pad built into a handheld never disconnects, so an unused one is read less often. */
const IDLE_AFTER_MS = 10_000;
const IDLE_POLL_MS = 40;

const MICROSOFT_VENDOR = "045e";

function handledNatively(pad: Gamepad): boolean {
  const id = pad.id.toLowerCase();
  if (id.includes("xinput")) return true;
  return id.includes(MICROSOFT_VENDOR);
}

const AUDIO_DEVICE = /headset|headphone|audio|cloud|\bmic\b/i;
const NON_GAMEPAD_VENDORS = ["0951", "03f0"];

export type GamepadShape = {
  id: string;
  mapping: string;
  buttons: readonly unknown[];
  axes: readonly number[];
};

function hasPadShape(pad: GamepadShape): boolean {
  return pad.buttons.length >= 8 && pad.axes.length >= 2;
}

export function isLikelyGamepad(pad: GamepadShape): boolean {
  const id = pad.id.toLowerCase();
  if (AUDIO_DEVICE.test(id)) return false;
  if (NON_GAMEPAD_VENDORS.some((vendor) => id.includes(`vendor: ${vendor}`))) return false;
  if (pad.mapping === "standard") return true;
  return hasPadShape(pad);
}

/**
 * The pads this page has to read itself, or null where the native reader sees every one.
 *
 * gilrs has no Android backend, so there it is the only reader and takes them all: an Xbox pad,
 * or a handheld in its Xbox mode, is one that Windows leaves to the native reader. Android lists
 * nothing but joysticks, which leaves no headset for the name to tell apart, while pads sold for
 * cloud gaming do carry that word.
 */
export function webGamepadRule(userAgent: string): ((pad: Gamepad) => boolean) | null {
  if (/Android/i.test(userAgent)) return hasPadShape;
  if (/Windows/i.test(userAgent)) return (pad) => !handledNatively(pad) && isLikelyGamepad(pad);
  return null;
}

const HAT_AXIS = 9;
/** Clockwise from up, the order Chromium spreads over -1 to 1. At rest it lies outside. */
const HAT: GpButton[][] = [
  ["dup"],
  ["dup", "dright"],
  ["dright"],
  ["ddown", "dright"],
  ["ddown"],
  ["ddown", "dleft"],
  ["dleft"],
  ["dup", "dleft"],
];

/** The D-pad of a pad Chromium has no mapping for, which it reports as one more axis. */
export function hatButtons(pad: GamepadShape): GpButton[] {
  const value = pad.axes[HAT_AXIS];
  if (pad.mapping === "standard" || value === undefined) return [];
  const step = Math.round(((value + 1) / 2) * 7);
  return Math.abs(value - ((step / 7) * 2 - 1)) < 0.05 ? (HAT[step] ?? []) : [];
}

export type WebGamepadHandlers = {
  /** `pad` is the id it has in `onPads`. */
  onButton: (button: GpButton, pressed: boolean, pad: number) => void;
  onAxis: (axis: GpAxis, value: number) => void;
  onPads: (pads: GamepadInfo[]) => void;
  /** Gate input dispatch (e.g. on window focus loss). Defaults to always allowed. */
  inputAllowed?: () => boolean;
};

export function startWebGamepadSource(h: WebGamepadHandlers): () => void {
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") {
    return () => {};
  }
  const mine = webGamepadRule(navigator.userAgent);
  if (!mine) return () => {};

  const inputAllowed = h.inputAllowed ?? (() => true);
  // What Harbor was told, over all pads together: a second pad lying still must neither release
  // a button held on the first nor bring its stick back to the middle. A button stays with the pad
  // it was pressed on.
  let held = new Map<GpButton, number>();
  let sticks = new Map<GpAxis, number>();
  // Buttons that were down while Harbor was not listening. Each counts again once released.
  let stale = new Set<GpButton>();
  let padSignature = "";
  let raf = 0;
  let timer = 0;
  let stopped = false;
  let polling = false;
  let lastInput = 0;

  const readPads = (): (Gamepad | null)[] => {
    try {
      return navigator.getGamepads();
    } catch {
      return [];
    }
  };

  const tell = (down: Map<GpButton, number>, moved: Map<GpAxis, number>) => {
    const released = [...held].filter(([button]) => !down.has(button));
    const pressed = [...down].filter(([button]) => !held.has(button));
    const axes = [...new Set([...sticks.keys(), ...moved.keys()])]
      .map((axis) => [axis, moved.get(axis) ?? 0] as const)
      .filter(([axis, value]) => value !== (sticks.get(axis) ?? 0));
    held = new Map([...down].map(([button, pad]) => [button, held.get(button) ?? pad]));
    sticks = moved;
    if (released.length || pressed.length || axes.length) lastInput = performance.now();
    for (const [button, pad] of released) h.onButton(button, false, pad);
    for (const [button, pad] of pressed) h.onButton(button, true, pad);
    for (const [axis, value] of axes) h.onAxis(axis, value);
  };

  const poll = () => {
    if (stopped) return;
    const active = readPads().filter((pad): pad is Gamepad => !!pad?.connected && mine(pad));

    const down = new Map<GpButton, number>();
    const moved = new Map<GpAxis, number>();
    for (const pad of active) {
      const press = (name: GpButton) => {
        if (!down.has(name)) down.set(name, WEB_ID_BASE + pad.index);
      };
      pad.buttons.forEach((btn, i) => {
        const name = STANDARD_BUTTONS[i];
        if (name && (btn.pressed || btn.value >= PRESS_THRESHOLD)) press(name);
      });
      hatButtons(pad).forEach(press);
      pad.axes.forEach((value, i) => {
        const name = STANDARD_AXES[i];
        if (!name || Math.abs(value) < REST) return;
        if (Math.abs(value) > Math.abs(moved.get(name) ?? 0)) moved.set(name, value);
      });
    }

    const signature = active.map((pad) => `${pad.index}:${pad.id}`).join("|");
    if (signature !== padSignature) {
      padSignature = signature;
      h.onPads(active.map((pad) => ({ id: WEB_ID_BASE + pad.index, name: pad.id })));
    }

    if (inputAllowed() && !document.hidden) {
      stale = new Set([...stale].filter((button) => down.has(button)));
      for (const button of stale) down.delete(button);
      tell(down, moved);
    } else {
      stale = new Set(down.keys());
      tell(new Map(), new Map());
    }

    polling = active.length > 0 && !document.hidden;
    if (!polling) return;
    if (performance.now() - lastInput > IDLE_AFTER_MS)
      timer = window.setTimeout(poll, IDLE_POLL_MS);
    else raf = requestAnimationFrame(poll);
  };

  const start = () => {
    if (stopped || polling) return;
    polling = true;
    lastInput = performance.now();
    raf = requestAnimationFrame(poll);
  };
  const onVisibility = () => {
    if (!document.hidden) start();
    // Frames stop with the page, and Android reports no release to a page in the background.
    else if (polling) {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      poll();
    }
  };

  window.addEventListener("gamepadconnected", start);
  document.addEventListener("visibilitychange", onVisibility);
  start();
  return () => {
    stopped = true;
    polling = false;
    cancelAnimationFrame(raf);
    window.clearTimeout(timer);
    window.removeEventListener("gamepadconnected", start);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
