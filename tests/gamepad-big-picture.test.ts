import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { createElement } from "react";
import * as bigPicture from "../src/lib/big-picture.tsx";
import * as layout from "../src/lib/gamepad/layout.ts";
import * as store from "../src/lib/gamepad/store.ts";
import { useNewPad } from "../src/lib/gamepad/use-new-pad.ts";
import { evaluateModule, withDomPage, type DomPage } from "./helpers/module-dom.ts";

const PAGE = `<div data-bp-root><button id="card">Card</button></div>`;

/** navigateBigPicture on a page of its own, with the keys that arrive on the focused card. */
async function inBigPicture(
  run: (at: {
    page: DomPage;
    go: (action: string, repeat?: boolean) => boolean;
    keys: () => string[];
  }) => void | Promise<void>,
) {
  await withDomPage(async (page) => {
    const keys: string[] = [];
    page.document.body.insertAdjacentHTML("beforeend", PAGE);
    page.document.getElementById("card")!.focus();
    page.window.addEventListener("keydown", (e) =>
      keys.push(`${(e.target as HTMLElement).id} ${e.key}${e.repeat ? " again" : ""}`),
    );
    const { pressBigPictureKey } = evaluateModule("src/lib/remote/inject-host-nav.ts", {
      "@/lib/keyboard-navigation": { dispatchTvNav: () => assert.fail("the desktop look") },
    });
    const { navigateBigPicture } = evaluateModule("src/lib/gamepad/big-picture-nav.ts", {
      "@/lib/big-picture": bigPicture,
      "@/lib/remote/inject-host-nav": { pressBigPictureKey },
    });
    bigPicture.enterBigPicture();
    try {
      await run({
        page,
        go: (action, repeat = false) => navigateBigPicture(action, repeat),
        keys: () => keys.splice(0),
      });
    } finally {
      bigPicture.exitBigPicture();
    }
  });
}

test("a pad moves Big Picture's highlight with the keys its remote sends", () =>
  inBigPicture(({ go, keys }) => {
    for (const action of ["up", "down", "left", "right", "select", "back"])
      assert.equal(go(action), true);
    assert.equal(
      keys().join(),
      "card ArrowUp,card ArrowDown,card ArrowLeft,card ArrowRight,card Enter,card Escape",
    );
    for (const action of ["prevTab", "nextTab", "options", "jump"]) go(action);
    assert.deepEqual(keys(), ["card PageUp", "card PageDown", "card ContextMenu", "card Home"]);
    go("down", true);
    assert.deepEqual(
      keys(),
      ["card ArrowDown again"],
      "a held direction glides instead of tapping",
    );
  }));

test("Start goes to Home, and from Home to the top bar", () =>
  inBigPicture(({ page, go, keys }) => {
    bigPicture.goBigPictureTab("movies");
    go("home");
    assert.deepEqual(
      bigPicture.getBigPictureState().stack.map((route) => route.kind),
      ["home"],
    );
    assert.deepEqual(keys(), []);
    go("home");
    assert.deepEqual(keys(), ["card Home"]);
    page.document.body.insertAdjacentHTML("beforeend", "<div data-bp-dialog></div>");
    assert.equal(go("home"), true);
    assert.deepEqual(keys(), [], "an open panel is closed with Back");
  }));

test("a window of the desktop look above Big Picture gets the pad", () =>
  inBigPicture(({ page, go, keys }) => {
    const { document } = page;
    const add = (html: string) => {
      document.body.insertAdjacentHTML("beforeend", html);
      return document.body.lastElementChild!;
    };
    const window = add('<div aria-modal="true"><button>Leave</button></div>');
    let top: Element = window.firstElementChild!;
    document.elementFromPoint = () => top;
    assert.equal(go("down"), false);
    // One that is still mounted behind Big Picture takes nothing.
    top = document.getElementById("card")!;
    assert.equal(go("down"), true);
    window.remove();
    top = add('<div data-bp-overlay aria-modal="true"></div>');
    assert.equal(go("down"), true, "Big Picture's own window");
    assert.deepEqual(keys(), ["card ArrowDown", "card ArrowDown"]);
  }));

test("without Big Picture on screen the pages keep the pad", () =>
  inBigPicture(({ page, go }) => {
    page.document.querySelector("[data-bp-root]")!.setAttribute("aria-hidden", "true");
    assert.equal(go("down"), false, "hidden behind a page of the desktop look");
    page.document.querySelector("[data-bp-root]")!.removeAttribute("aria-hidden");
    assert.equal(go("down"), true);
    bigPicture.exitBigPicture();
    assert.equal(go("down"), false);
  }));

test("a pad is news once, and again when the handheld changes its mode", () =>
  withDomPage(async ({ render, act }) => {
    const news: string[] = [];
    const Watch = () => {
      useNewPad((pad) => news.push(pad.name));
      return null;
    };
    const connect = (...names: string[]) =>
      act(() => store.publishGamepads(names.map((name, i) => ({ id: 1000 + i, name }))));
    store.publishGamepads([{ id: 1000, name: "Built in" }]);
    try {
      await render(createElement(Watch));
      assert.deepEqual(news, [], "there from the start");
      await connect("Built in");
      await connect("Xbox Wireless Controller");
      await connect("Xbox Wireless Controller", "Built in");
      await connect("Xbox Wireless Controller", "Built in");
      assert.deepEqual(news, ["Xbox Wireless Controller", "Built in"]);
    } finally {
      await connect();
    }
  }));

test("hints name the button that is printed on the connected pad", () =>
  withDomPage(async ({ render, act, document }) => {
    let controllerConfirm = "auto";
    const { usePadButtons } = evaluateModule("src/lib/gamepad/use-pad-buttons.ts", {
      "@/lib/settings": { useSettings: () => ({ settings: { controllerConfirm } }) },
      "./layout": layout,
      "./store": store,
    });
    const Hint = () => {
      const pad = usePadButtons();
      const text = pad
        ? [pad.select, pad.back].map((b) => layout.buttonLabel(b, pad.layout)).join()
        : "Enter,Esc";
      return createElement("p", null, text);
    };
    const shows = async (names: string[], confirm = "auto") => {
      await act(() => store.publishGamepads(names.map((name, id) => ({ id, name }))));
      controllerConfirm = confirm;
      await render(createElement(Hint, { key: names.join() + confirm }));
      await act(() => {});
      return document.querySelector("p")!.textContent;
    };
    assert.equal(await shows([]), "Enter,Esc");
    assert.equal(await shows(["Xbox Wireless Controller"]), "A,B");
    assert.equal(await shows(["DualSense Wireless Controller"]), "×,○");
    assert.equal(await shows(["Nintendo Switch Pro Controller"]), "A,B");
    assert.equal(await shows(["Nintendo Switch Pro Controller"], "south"), "B,A");
    assert.equal(await shows(["Xbox Wireless Controller"], "east"), "B,A");
    // With several connected they follow the hand.
    await shows(["DualSense Wireless Controller", "Nintendo Switch Pro Controller"]);
    for (const [id, text] of [
      [1, "A,B"],
      [0, "×,○"],
    ] as const) {
      await act(() => store.noteGamepadInHand(id));
      assert.equal(document.querySelector("p")!.textContent, text);
    }
    await act(() => store.publishGamepads([]));
  }));

test("nothing but the reader asks the browser to announce pads", () => {
  // On Android one listener is enough for the page to swallow the pad's own arrow keys, read or not.
  for (const folder of ["src/views/big-picture", "src/components"])
    for (const file of readdirSync(folder, { recursive: true, encoding: "utf8" }))
      if (/\.tsx?$/.test(file))
        assert.doesNotMatch(readFileSync(join(folder, file), "utf8"), /gamepadconnected/, file);
});
