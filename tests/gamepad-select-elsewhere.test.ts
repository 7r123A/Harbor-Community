import assert from "node:assert/strict";
import test from "node:test";
import { createElement, useRef } from "react";
import * as capture from "../src/lib/gamepad/capture.ts";
import * as layout from "../src/lib/gamepad/layout.ts";
import * as live from "../src/lib/gamepad/live.ts";
import * as mapping from "../src/lib/gamepad/mapping.ts";
import * as pointer from "../src/lib/gamepad/pointer.ts";
import * as store from "../src/lib/gamepad/store.ts";
import { isLikelyGamepad } from "../src/lib/gamepad/web-source.ts";
import { evaluateModule, withDomPage, type DomPage } from "./helpers/module-dom.ts";

const XBOX = "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 02e0)";
const NINTENDO = "Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)";

/** The page with a few more of the browser's own names, and frames the test lets pass by hand. */
async function onPage(run: (page: DomPage, frame: () => void) => Promise<void>) {
  const g = globalThis as Record<string, unknown>;
  await withDomPage(async (page) => {
    const { window } = page;
    let frames: (() => void)[] = [];
    const names = {
      innerWidth: 1280,
      innerHeight: 720,
      HTMLInputElement: window.HTMLInputElement,
      HTMLSelectElement: window.HTMLSelectElement,
      HTMLTextAreaElement: window.HTMLTextAreaElement,
      HTMLButtonElement: window.HTMLButtonElement,
      CustomEvent: window.CustomEvent,
      MutationObserver: window.MutationObserver,
      requestAnimationFrame: (next: () => void) => frames.push(next),
      cancelAnimationFrame: () => (frames = []),
    };
    const before = Object.entries(names).map(([name, value]) => {
      const was = Object.getOwnPropertyDescriptor(g, name);
      Object.defineProperty(g, name, { value, configurable: true, writable: true });
      return () => (was ? Object.defineProperty(g, name, was) : delete g[name]);
    });
    try {
      await run(page, () => {
        const due = frames;
        frames = [];
        for (const next of due) next();
      });
    } finally {
      // What was on the page still needs these names to leave it.
      await page.render(createElement("i"));
      for (const restore of before) restore();
    }
  });
}

test("in the menu of the retro games every pad selects with its own button", () =>
  onPage(async ({ document, render }, frame) => {
    const pads = [XBOX, NINTENDO].map((id, index) => ({
      id,
      index,
      connected: true,
      mapping: "standard",
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
    }));
    const browser = Object.getOwnPropertyDescriptor(globalThis, "navigator")!;
    Object.defineProperty(globalThis, "navigator", {
      value: { getGamepads: () => pads },
      configurable: true,
    });
    document.hasFocus = () => true;
    let controllerConfirm = "auto";
    const { useRetroNavigation } = evaluateModule("src/views/games/use-retro-navigation.ts", {
      "@/lib/gamepad/capture": { isGamepadCaptured: () => false, setGamepadCapture() {} },
      "@/lib/gamepad/layout": layout,
      "@/lib/gamepad/web-source": { isLikelyGamepad },
      "@/lib/games/retro-controls": { RETRO_PAD_AXES: [], RETRO_PAD_BUTTONS: [] },
      "@/lib/settings": { useSettings: () => ({ settings: { controllerConfirm } }) },
    });
    const heard: string[] = [];
    const Menu = () => {
      const root = useRef<HTMLDivElement>(null);
      useRetroNavigation(root, false, (action: string) => heard.push(action));
      return createElement(
        "div",
        { ref: root },
        createElement("button", { onClick: () => heard.push("select") }, "Save"),
      );
    };
    const press = (pad: number, button: number) => {
      pads[pad]!.buttons[button] = { pressed: true, value: 1 };
      frame();
      pads[pad]!.buttons[button] = { pressed: false, value: 0 };
      frame();
      return heard.splice(0).join();
    };
    try {
      await render(createElement(Menu));
      document.querySelector("button")!.focus();
      const [bottom, right] = [0, 1];
      assert.deepEqual([press(0, bottom), press(0, right)], ["select", "play"]);
      assert.deepEqual([press(1, right), press(1, bottom)], ["select", "play"]);
      controllerConfirm = "south";
      await render(createElement(Menu));
      assert.deepEqual([press(1, bottom), press(1, right)], ["select", "play"], "the setting wins");
    } finally {
      Object.defineProperty(globalThis, "navigator", browser);
    }
  }));

/** The part that clicks what lies under the pointer, on a page without the rest of Harbor. */
async function runner({
  phone = () => false,
  press = () => {},
}: { phone?: () => boolean; press?: (type: string, key: { key: string }) => void } = {}) {
  const { GamepadRunner } = evaluateModule("src/components/gamepad-runner.tsx", {
    "react-dom": await import("react-dom"),
    "@/components/gamepad-cursor": { GamepadCursor: () => null },
    "@/lib/gamepad/capture": capture,
    "@/lib/gamepad/live": live,
    "@/lib/gamepad/mapping": mapping,
    "@/lib/gamepad/pointer": pointer,
    "@/lib/gamepad/store": store,
    "@/lib/gamepad/use-gamepad": { useGamepad() {}, press },
    "@/lib/i18n": { useT: () => (text: string) => text },
    "@/lib/keyboard-navigation": { tvHover() {} },
    "@/lib/platform": { isAndroid: phone, isMobilePhoneLayout: phone },
    "@/lib/settings": {
      useSettings: () => ({ settings: { hotkeys: { playerPlayPause: "k" } } }),
    },
  });
  return GamepadRunner;
}

test("with the pointer on the film A pauses, on a phone as well", () =>
  onPage(async ({ document, render, act }) => {
    document.body.insertAdjacentHTML("beforeend", "<div data-player-click-stage></div>");
    const stage = document.querySelector("[data-player-click-stage]")!;
    document.elementFromPoint = () => stage;
    let phone = true;
    const heard: string[] = [];
    stage.addEventListener("mousedown", () => heard.push("click"));
    const GamepadRunner = await runner({
      phone: () => phone,
      press: (type, key) => heard.push(`${type} ${key.key}`),
    });
    const hold = async (down: boolean) => {
      pointer.setGamepadPointer(true);
      await act(() => live.setLiveSelect(down));
      return heard.splice(0);
    };
    try {
      await render(createElement(GamepadRunner));
      assert.deepEqual(await hold(true), ["keydown k"], "held, it speeds the film up");
      assert.deepEqual(await hold(false), ["keyup k"]);
      phone = false;
      assert.deepEqual(await hold(true), ["click"], "elsewhere a click on the film is Play");
      assert.deepEqual(await hold(false), []);
    } finally {
      pointer.setGamepadPointer(false);
    }
  }));

test("the controller test stays stopped when the button that selects ended it", () =>
  onPage(async ({ document, render, act }) => {
    document.body.insertAdjacentHTML("beforeend", "<button id='test'>Test controller</button>");
    const button = document.getElementById("test")!;
    document.elementFromPoint = () => button;
    let clicks = 0;
    button.addEventListener("click", () => {
      clicks++;
      capture.setGamepadCapture(!capture.isGamepadCaptured());
    });
    const select = (down: boolean) => act(() => live.setLiveSelect(down));
    // On a Nintendo pad the button to hold is the one that selects.
    const heldLongEnough = () => act(() => capture.setGamepadCapture(false));
    try {
      await render(createElement(await runner()));
      pointer.setGamepadPointer(true);
      await select(true);
      assert.deepEqual([clicks, capture.isGamepadCaptured()], [1, true], "the test runs");
      await select(false);
      await select(true);
      await heldLongEnough();
      assert.deepEqual([clicks, capture.isGamepadCaptured()], [1, false], "and stays stopped");
      await select(false);
      await select(true);
      assert.deepEqual([clicks, capture.isGamepadCaptured()], [2, true], "a new press starts it");
      await heldLongEnough();
      assert.deepEqual([clicks, capture.isGamepadCaptured()], [2, false], "held from the start");
      await select(false);
    } finally {
      pointer.setGamepadPointer(false);
      capture.setGamepadCapture(false);
    }
  }));
