import assert from "node:assert/strict";
import test from "node:test";
import {
  actingButton,
  buttonLabel,
  confirmButton,
  detectLayout,
  padName,
  sanitizeControllerConfirm,
} from "../src/lib/gamepad/layout.ts";
import { keyForBinding, playerKey } from "../src/lib/gamepad/mapping.ts";
import { setGamepadPointer } from "../src/lib/gamepad/pointer.ts";
import { stickDirection } from "../src/lib/gamepad/stick.ts";
import { eventToBinding, HOTKEYS, digitGroup } from "../src/lib/hotkeys.ts";
import { gamepadHook } from "./helpers/gamepad-hook.ts";

const NINTENDO_PAD = "Nintendo Switch Pro Controller";
const film = { meta: {} };

test("a stick gives one direction at a time and does not chatter", () => {
  assert.equal(stickDirection(0.2, 0.1, 0.3, null), null);
  assert.equal(stickDirection(0.9, 0.4, 0.3, null), "right");
  assert.equal(stickDirection(-0.3, -0.8, 0.3, null), "up");
  // Held just under the threshold it was taken up at.
  assert.equal(stickDirection(0.25, 0, 0.3, "right"), "right");
  assert.equal(stickDirection(0.2, 0, 0.3, "right"), null);
  // A push along the diagonal stays with the direction it began in.
  assert.equal(stickDirection(0.6, 0.65, 0.3, "right"), "right");
  assert.equal(stickDirection(0.5, 0.8, 0.3, "right"), "down");
});

test("each make of controller is told apart by the name it reports", () => {
  for (const [name, layout] of [
    ["Xbox Wireless Controller", "xbox"],
    ["Some Handheld Gamepad", "xbox"],
    ["DualSense Wireless Controller", "ps"],
    ["Wireless Controller (Vendor: 054c Product: 09cc)", "ps"],
    [NINTENDO_PAD, "nintendo"],
    ["Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)", "nintendo"],
    ["Joy-Con (R)", "nintendo"],
  ] as const)
    assert.equal(detectLayout([name]), layout, name);
  assert.equal(detectLayout([]), null);
  assert.equal(
    padName("Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)"),
    "Pro Controller",
  );
  assert.equal(padName("Xbox Wireless Controller"), "Xbox Wireless Controller");
});

test("the button marked A selects on every pad", () => {
  for (const layout of ["xbox", "nintendo"] as const)
    assert.equal(buttonLabel(confirmButton("auto", layout), layout), "A");
  assert.equal(confirmButton("auto", "ps"), "south");
  assert.equal(confirmButton("east", "xbox"), "east");
  assert.equal(confirmButton("south", "nintendo"), "south");
  assert.equal(actingButton("east", "east"), "south");
  assert.equal(actingButton("south", "east"), "east");
  assert.equal(actingButton("north", "east"), "north");
  assert.equal(sanitizeControllerConfirm("sideways"), "auto");
});

test("a shortcut turns into the key press that sets it off", () => {
  for (const def of HOTKEYS) {
    if (digitGroup(def.id) || !def.defaultBinding) continue;
    const press = keyForBinding(def.defaultBinding) as KeyboardEvent;
    assert.equal(eventToBinding(press), def.defaultBinding, def.id);
  }
  assert.equal(playerKey("playerStats", { playerStats: "off" }), null);
});

test("either stick or D-pad moves through the pages, and only the first step is a press", async () => {
  const pad = await gamepadHook();
  try {
    let focused = 0;
    pad.document.addEventListener("harbor-controller-focus", () => focused++);
    pad.push("ly", 0.9);
    pad.push("lx", 0.4);
    assert.deepEqual(pad.heard(), ["page: down"], "the drift to the side is no second step");
    assert.equal(focused, 1, "a field the stick lands on opens the controller's keyboard");
    await pad.settle(180);
    const again = pad.heard();
    assert.ok(again.length >= 2 && again.every((line) => line === "page: down again"), `${again}`);
    pad.push("ly", 0);
    pad.push("lx", 0);
    await pad.settle(120);
    pad.heard();
    await pad.settle(120);
    assert.deepEqual(pad.heard(), []);
    pad.press("dright");
    pad.release("dright");
    assert.deepEqual(pad.heard(), ["page: right"]);
  } finally {
    pad.close();
  }
});

test("on a Nintendo pad A, on the right, selects and plays", async () => {
  const pad = await gamepadHook({ pads: [NINTENDO_PAD] });
  try {
    pad.press("east");
    pad.press("south");
    assert.deepEqual(pad.heard(), ["page: select", "page: back"]);
    pad.play(film);
    pad.press("east");
    pad.release("east");
    pad.press("south");
    assert.deepEqual(pad.heard(), ["film: Space", "film: Escape"]);
  } finally {
    pad.close();
  }
});

test("each pad goes by its own make while another one is connected", async () => {
  const pad = await gamepadHook({ pads: ["Xbox Wireless Controller", NINTENDO_PAD] });
  const [xbox, nintendo] = [0, 1];
  try {
    pad.press("south", xbox);
    assert.equal(pad.selecting(), true, "the pointer clicks with the same button");
    pad.release("south", xbox);
    assert.equal(pad.selecting(), false);
    pad.press("east", xbox);
    assert.equal(pad.selecting(), false);
    pad.press("east", nintendo);
    assert.equal(pad.selecting(), true);
    pad.press("south", nintendo);
    assert.deepEqual(pad.heard(), ["page: select", "page: back", "page: select", "page: back"]);
  } finally {
    pad.close();
  }
});

test("a button ends what it began, also when a Nintendo pad is connected in between", async () => {
  const pad = await gamepadHook({ player: film });
  try {
    pad.press("south");
    await pad.connect(NINTENDO_PAD);
    pad.release("south");
    assert.deepEqual(pad.heard(true), ["film: Space", "film: Space up"], "no speed left up");
  } finally {
    pad.close();
  }
});

test("the choice of confirm button beats what the pad's name suggests", async () => {
  const swapped = await gamepadHook({ settings: { controllerConfirm: "east" } });
  swapped.press("east");
  assert.deepEqual(swapped.heard(), ["page: select"]);
  swapped.close();
  const kept = await gamepadHook({
    pads: [NINTENDO_PAD],
    settings: { controllerConfirm: "south" },
  });
  kept.press("south");
  assert.deepEqual(kept.heard(), ["page: select"]);
  kept.close();
});

test("in a film the buttons follow the shortcuts the user has set", async () => {
  const pad = await gamepadHook({
    player: film,
    settings: { hotkeys: { playerStats: "off", playerSeekForward10: "ctrl+l" } },
  });
  try {
    pad.press("north");
    pad.press("rt");
    pad.release("rt");
    pad.press("lt");
    pad.release("lt");
    assert.deepEqual(pad.heard(), ["film: ctrl+l", "film: ArrowLeft"]);
  } finally {
    pad.close();
  }
});

test("Play is held for as long as its button is, and never left held", async () => {
  const pad = await gamepadHook({ player: film });
  try {
    pad.press("south");
    await pad.settle(150);
    assert.deepEqual(pad.heard(true), ["film: Space"], "one press, still down");
    pad.release("south");
    assert.deepEqual(pad.heard(true), ["film: Space up"]);
    for (const lost of [
      () => pad.window.dispatchEvent(new pad.window.Event("blur")),
      () => pad.says({ kind: "disconnected" }),
    ]) {
      pad.press("south");
      lost();
      assert.deepEqual(pad.heard(true), ["film: Space", "film: Space up"]);
      pad.release("south");
      assert.deepEqual(pad.heard(true), []);
    }
  } finally {
    pad.close();
  }
});

test("Back leaves the film with a moved shortcut, once nothing in it closed on Escape", async () => {
  const pad = await gamepadHook({ player: film, settings: { hotkeys: { playerClose: "q" } } });
  try {
    pad.press("east");
    assert.deepEqual(pad.heard(), ["film: Escape", "film: q"]);
    const menu = (event: Event) => event.preventDefault();
    pad.window.addEventListener("keydown", menu, { once: true });
    pad.press("east");
    assert.deepEqual(pad.heard(), ["film: Escape"], "the menu took it");
  } finally {
    pad.close();
  }
});

test("Back with a moved shortcut closes a window over the film and stays in it", async () => {
  const windows = {
    // As modal-shell.tsx does it: the press ends there, and nothing says that it was taken.
    "stops the press": (event: Event) => event.stopImmediatePropagation(),
    "tells nobody": () => {},
  };
  for (const [how, answer] of Object.entries(windows)) {
    const pad = await gamepadHook({
      player: film,
      settings: { hotkeys: { playerClose: "q" } },
      html: `<div role="dialog" aria-modal="true" style="position:fixed"></div>`,
    });
    try {
      const over = pad.document.querySelector("[role=dialog]")!;
      const close = (event: Event) => {
        if ((event as KeyboardEvent).key !== "Escape" || !over.isConnected) return;
        answer(event);
        over.remove();
      };
      pad.window.addEventListener("keydown", close, true);
      pad.press("east");
      pad.release("east");
      assert.equal(over.isConnected, false, how);
      assert.ok(!pad.heard().includes("film: q"), `the film stays: ${how}`);
      pad.press("east");
      assert.deepEqual(pad.heard(), ["film: Escape", "film: q"], "the next one leaves");
    } finally {
      pad.close();
    }
  }
});

test("a held trigger keeps seeking and the right stick turns the volume", async () => {
  const pad = await gamepadHook({ player: film });
  try {
    pad.press("rt");
    await pad.settle(180);
    pad.release("rt");
    const seeks = pad.heard();
    assert.ok(seeks.length >= 3 && seeks.every((line) => line === "film: ArrowRight"), `${seeks}`);
    pad.push("ry", -0.9);
    pad.push("ry", 0.05);
    assert.deepEqual(pad.heard(), ["film: ArrowUp"]);
  } finally {
    pad.close();
  }
});

test("the controller's own keyboard keeps the pad to itself", async () => {
  const pad = await gamepadHook({
    html: "<input><div data-controller-keyboard><button>q</button></div>",
  });
  try {
    let closed = 0;
    let typed = 0;
    pad.window.addEventListener("harbor:controller-keyboard-close", () => closed++);
    pad.document.querySelector("button")!.addEventListener("click", () => typed++);
    pad.press("dright");
    assert.equal(pad.document.activeElement?.textContent, "q");
    pad.press("south");
    for (const button of ["north", "west", "lb", "rb", "start", "east"]) pad.press(button);
    assert.deepEqual([closed, typed], [1, 1]);
    assert.deepEqual(pad.heard(), [], "the page behind it stays as it is");
    // The pointer presses the key it is over, so Select must not press it as well.
    setGamepadPointer(true);
    pad.press("south");
    assert.equal(typed, 1);
    pad.press("dright");
    pad.press("south");
    assert.equal(typed, 2);
  } finally {
    setGamepadPointer(false);
    pad.close();
  }
});

test("Select leaves the click to the pointer while that is on screen", async () => {
  const pad = await gamepadHook();
  try {
    setGamepadPointer(true);
    pad.press("south");
    assert.deepEqual(pad.heard(), []);
    // A direction puts the pointer away, so Select is about the highlight again.
    pad.press("ddown");
    pad.press("south");
    assert.deepEqual(pad.heard(), ["page: down", "page: select"]);
  } finally {
    setGamepadPointer(false);
    pad.close();
  }
});

test("Big Picture gets every press first, and layers above it keep theirs", async () => {
  const taken: string[] = [];
  const pad = await gamepadHook({
    bigPicture: (action, repeat) => {
      taken.push(`${action}${repeat ? " again" : ""}`);
      return true;
    },
  });
  try {
    for (const button of ["dup", "south", "east", "west", "north", "lb", "rb", "start"])
      pad.press(button);
    pad.release("dup");
    assert.equal(taken.splice(0).join(), "up,select,back,jump,options,prevTab,nextTab,home");
    assert.deepEqual(pad.heard(), []);
    pad.document.body.insertAdjacentHTML("beforeend", "<div data-harbor-image-viewer></div>");
    pad.press("east");
    assert.deepEqual([taken, pad.heard()], [[], ["page: back"]]);
  } finally {
    pad.close();
  }
});
