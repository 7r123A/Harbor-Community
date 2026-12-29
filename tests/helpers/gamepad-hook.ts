import { JSDOM } from "jsdom";
import * as layout from "../../src/lib/gamepad/layout.ts";
import * as mapping from "../../src/lib/gamepad/mapping.ts";
import * as pointer from "../../src/lib/gamepad/pointer.ts";
import * as stick from "../../src/lib/gamepad/stick.ts";
import * as dock from "../../src/lib/player/docked-navigation.ts";
import { hookHarness } from "./hook-harness.ts";

const SETTINGS = {
  controllerSupportEnabled: true,
  controllerBackgroundInput: false,
  controllerDeadzone: 0.3,
  controllerRepeatMs: 40,
  controllerInitialDelayMs: 60,
  controllerConfirm: "auto",
  hotkeys: {} as Record<string, string>,
};

type Options = {
  settings?: Partial<typeof SETTINGS>;
  /** The film that is playing, or null for Harbor's pages. */
  player?: object | null;
  /** Names of the connected pads. The place in the list is the pad's id. */
  pads?: string[];
  /** Whether Big Picture takes a direction or button. */
  bigPicture?: (action: string, repeat: boolean) => boolean;
  html?: string;
};

/** useGamepad with a pad in the test's hand. `heard` lists what reached the page and the film. */
export async function gamepadHook({
  settings = {},
  player = null,
  pads = ["Xbox Wireless Controller"],
  bigPicture = () => false,
  html = "",
}: Options = {}) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, {
    pretendToBeVisual: true,
  });
  const { window } = dom;
  Object.assign(window, { __TAURI_INTERNALS__: {} });
  const heard: string[] = [];
  let selecting = false;
  const { document, KeyboardEvent, Event, HTMLElement, HTMLDialogElement } = window;
  const layers = hookHarness(
    "src/lib/back-layer.ts",
    "closeTopBackLayer",
    {
      "./back-intercept": { hasBackHandlers: () => false },
      "./keyboard-navigation/geometry": { isVisible: () => true },
    },
    {
      window,
      document,
      KeyboardEvent,
      Event,
      HTMLElement,
      HTMLDialogElement,
      getComputedStyle: window.getComputedStyle.bind(window),
    },
  );
  const using = { ...SETTINGS, ...settings };
  let film = player;
  let says!: (event: object) => void;
  const hook = hookHarness(
    "src/lib/gamepad/use-gamepad.ts",
    "useGamepad",
    {
      "@tauri-apps/api/core": {
        invoke: async (command: string) =>
          command === "gamepad_list" ? pads.map((name, id) => ({ id, name })) : undefined,
      },
      "@tauri-apps/api/event": {
        listen: async (_name: string, hear: typeof says) => {
          says = hear;
          return () => {};
        },
      },
      "@/lib/remote/inject-host-nav": {
        injectHostNav: (way: string) => heard.push(`page: ${way}`),
      },
      "@/lib/back-layer": {
        closeTopBackLayer: (otherwise: () => void) => layers.render(otherwise),
      },
      "@/lib/tauri-unlisten": { makeSafeTauriUnlisten: (off: unknown) => off },
      "@/lib/player/docked-navigation": dock,
      "@/lib/settings": { useSettings: () => ({ settings: using }) },
      "@/lib/view": { useView: () => ({ player: film }) },
      "@/lib/keyboard-navigation": {
        dispatchTvNav: (way: string, repeat: boolean) =>
          heard.push(`page: ${way}${repeat ? " again" : ""}`),
      },
      "./big-picture-nav": { navigateBigPicture: bigPicture },
      "./capture": { isGamepadCaptured: () => false },
      "./store": { noteGamepadInHand() {}, publishGamepads() {} },
      "./live": {
        resetLiveGamepad() {},
        setLiveAxis() {},
        setLiveButton() {},
        setLiveSelect: (on: boolean) => (selecting = on),
      },
      "./web-source": { startWebGamepadSource: () => () => {} },
      "./layout": layout,
      "./mapping": mapping,
      "./pointer": pointer,
      "./stick": stick,
    },
    {
      window,
      document: window.document,
      Event: window.Event,
      CustomEvent: window.CustomEvent,
      KeyboardEvent: window.KeyboardEvent,
      HTMLElement: window.HTMLElement,
      HTMLInputElement: window.HTMLInputElement,
      HTMLTextAreaElement: window.HTMLTextAreaElement,
    },
  );
  for (const type of ["keydown", "keyup"] as const)
    window.addEventListener(type, (event) => {
      const mods = [event.ctrlKey && "ctrl+", event.shiftKey && "shift+", event.altKey && "alt+"];
      const key = event.key === " " ? "Space" : event.key;
      if (type === "keydown") heard.push(`film: ${mods.filter(Boolean).join("")}${key}`);
      else heard.push(`film: ${key} up`);
    });
  hook.render();
  const settle = (ms = 0) => new Promise((done) => setTimeout(done, ms));
  await settle();
  const button = (id: number, name: string, pressed: boolean) =>
    says({ payload: { kind: "button", id, button: name, pressed } });
  return {
    window,
    document: window.document,
    settle,
    /** A press on the first pad, or on the one with that id. */
    press: (name: string, id = 0) => button(id, name, true),
    release: (name: string, id = 0) => button(id, name, false),
    /** Another pad is connected while the others stay. */
    connect: async (name: string) => {
      pads = [...pads, name];
      says({ payload: { kind: "connected", id: pads.length - 1, name } });
      await settle();
    },
    /** Whether the button that selects is down for the pointer. */
    selecting: () => selecting,
    push: (axis: string, value: number) => says({ payload: { kind: "axis", axis, value } }),
    says: (payload: object) => says({ payload }),
    play: (next: object | null) => {
      film = next;
      hook.render();
    },
    /** What arrived since the last call, key releases left out unless asked for. */
    heard: (releases = false) =>
      heard.splice(0).filter((line) => releases || !line.endsWith(" up")),
    close: () => {
      hook.unmount();
      dom.window.close();
    },
  };
}
