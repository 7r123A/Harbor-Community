import assert from "node:assert/strict";
import test from "node:test";
import {
  hatButtons,
  startWebGamepadSource,
  webGamepadRule,
  type WebGamepadHandlers,
} from "../src/lib/gamepad/web-source.ts";

const ANDROID =
  "Mozilla/5.0 (Linux; Android 13; Handheld) AppleWebKit/537.36 Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36";
const WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36";
const MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";

type FakePad = {
  id: string;
  index: number;
  mapping: string;
  connected: boolean;
  axes: number[];
  buttons: { pressed: boolean; touched: boolean; value: number }[];
};

const NINTENDO = "Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)";
const XBOX_MODE = "Xbox Wireless Controller (Vendor: 045e Product: 02e0)";
const OTHER_MODE = "Handheld Gamepad (Vendor: 2020 Product: 0111)";

function fakePad(id: string, mapping = "standard", index = 0, buttons = 17, axes = 4): FakePad {
  return {
    id,
    index,
    mapping,
    connected: true,
    axes: Array.from({ length: axes }, () => 0),
    buttons: Array.from({ length: buttons }, () => ({ pressed: false, touched: false, value: 0 })),
  };
}

/** A page whose frames, clock and pads the test moves by hand. */
function page(userAgent: string, handlers: Partial<WebGamepadHandlers> = {}) {
  const pads: (FakePad | null)[] = [null, null, null, null];
  const heard: string[] = [];
  const names: string[][] = [];
  const g = globalThis as Record<string, unknown>;
  const keys = [
    "navigator",
    "document",
    "window",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "performance",
  ];
  const before = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(g, key)]));
  let now = 0;
  let next = 1;
  const frames = new Map<number, () => void>();
  const timers = new Map<number, { at: number; run: () => void }>();
  const win = Object.assign(new EventTarget(), {
    setTimeout: (run: () => void, ms: number) => {
      timers.set(next, { at: now + ms, run });
      return next++;
    },
    clearTimeout: (id: number) => timers.delete(id),
  });
  const doc = Object.assign(new EventTarget(), { hidden: false });
  let reads = 0;
  const fakes: Record<string, unknown> = {
    navigator: {
      userAgent,
      getGamepads: () => {
        reads++;
        return pads;
      },
    },
    document: doc,
    window: win,
    requestAnimationFrame: (run: () => void) => {
      frames.set(next, run);
      return next++;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
    performance: { now: () => now },
  };
  for (const key of keys)
    Object.defineProperty(g, key, { value: fakes[key], configurable: true, writable: true });
  let focused = true;
  const stop = startWebGamepadSource({
    onButton: (button, pressed) => heard.push(`${button} ${pressed ? "down" : "up"}`),
    onAxis: (axis, value) => heard.push(`${axis} ${value}`),
    onPads: (list) => names.push(list.map((pad) => pad.name)),
    inputAllowed: () => focused,
    ...handlers,
  });
  return {
    pads,
    names,
    heard: () => heard.splice(0),
    reads: () => {
      const count = reads;
      reads = 0;
      return count;
    },
    focus: (on: boolean) => (focused = on),
    hide: (hidden: boolean) => {
      doc.hidden = hidden;
      doc.dispatchEvent(new Event("visibilitychange"));
    },
    plug: (pad: FakePad) => {
      pads[pad.index] = pad;
      win.dispatchEvent(new Event("gamepadconnected"));
    },
    press: (pad: FakePad, button: number, down = true) =>
      (pad.buttons[button] = { pressed: down, touched: down, value: down ? 1 : 0 }),
    /** Lets `ms` pass at 60 frames a second. */
    run: (ms = 17) => {
      const end = now + ms;
      do {
        now = Math.min(end, now + 17);
        for (const [id, { at, run }] of timers) if (at <= now && timers.delete(id)) run();
        const due = [...frames.values()];
        frames.clear();
        for (const run of due) run();
      } while (now < end);
    },
    waiting: () => frames.size + timers.size,
    close: () => {
      stop();
      for (const [key, was] of before) {
        if (was) Object.defineProperty(g, key, was);
        else delete g[key];
      }
    },
  };
}

test("a button belongs to the pad it was pressed on until it is let go", () => {
  const told: string[] = [];
  const at = page(ANDROID, {
    onButton: (button, pressed, pad) => told.push(`${pad} ${button} ${pressed ? "down" : "up"}`),
  });
  try {
    const [first, second] = [fakePad(XBOX_MODE), fakePad(NINTENDO, "standard", 1)];
    at.plug(first);
    at.plug(second);
    at.run();
    at.press(second, 0);
    at.run();
    at.press(first, 0);
    at.run();
    at.press(second, 0, false);
    at.press(first, 1);
    at.run();
    at.press(first, 0, false);
    at.run();
    assert.deepEqual(told, ["1001 south down", "1000 east down", "1001 south up"]);
  } finally {
    at.close();
  }
});

test("Android reads every pad itself, whichever mode the handheld is in", () => {
  const rule = webGamepadRule(ANDROID)!;
  const takes = (pad: FakePad) => rule(pad as unknown as Gamepad);
  assert.equal(takes(fakePad(XBOX_MODE)), true);
  assert.equal(takes(fakePad(OTHER_MODE, "")), true);
  assert.equal(takes(fakePad("Pro Controller", "standard")), true);
  assert.equal(takes(fakePad("HyperX Clutch Cloud Gaming Pad (Vendor: 0951)", "")), true);
  assert.equal(takes(fakePad("Remote", "", 0, 3, 0)), false);
});

test("the native reader keeps the pads it can see", () => {
  const rule = webGamepadRule(WINDOWS)!;
  const takes = (pad: FakePad) => rule(pad as unknown as Gamepad);
  assert.equal(takes(fakePad("Xbox 360 Controller (XInput STANDARD GAMEPAD)")), false);
  assert.equal(takes(fakePad("Xbox (STANDARD GAMEPAD Vendor: 045e Product: 0b13)")), false);
  assert.equal(takes(fakePad("Wireless Controller (Vendor: 054c Product: 0ce6)")), true);
  assert.equal(takes(fakePad("HyperX Cloud III (Vendor: 03f0 Product: 0d93)", "", 0, 12)), false);
  assert.equal(webGamepadRule(MAC), null);
});

for (const [mode, mapping] of [
  [XBOX_MODE, "standard"],
  [OTHER_MODE, ""],
] as const)
  test(`buttons, D-pad and sticks arrive from ${mode}`, () => {
    const at = page(ANDROID);
    try {
      const pad = fakePad(mode, mapping);
      at.plug(pad);
      at.run();
      assert.deepEqual(at.names, [[mode]]);
      for (const button of [0, 1, 13, 15, 9]) {
        at.press(pad, button);
        at.run();
        at.press(pad, button, false);
        at.run();
      }
      pad.axes[1] = 0.8;
      at.run();
      pad.axes[1] = 0;
      at.run();
      assert.deepEqual(at.heard(), [
        ...["south", "east", "ddown", "dright", "start"].flatMap((b) => [`${b} down`, `${b} up`]),
        "ly 0.8",
        "ly 0",
      ]);
    } finally {
      at.close();
    }
  });

test("changing the controller mode releases what was held and carries on with the new pad", () => {
  const at = page(ANDROID);
  try {
    const first = fakePad(XBOX_MODE);
    at.plug(first);
    at.press(first, 13);
    first.axes[0] = 1;
    at.run();
    assert.deepEqual(at.heard(), ["ddown down", "lx 1"]);

    // The same place in the list, so nothing but the name tells the two apart.
    const second = fakePad(OTHER_MODE, "");
    at.plug(second);
    at.run();
    assert.deepEqual(at.heard(), ["ddown up", "lx 0"]);
    assert.deepEqual(at.names, [[XBOX_MODE], [OTHER_MODE]]);

    at.press(second, 0);
    at.run();
    assert.deepEqual(at.heard(), ["south down"]);
  } finally {
    at.close();
  }
});

test("a pad taken away lets go of everything", () => {
  const at = page(ANDROID);
  try {
    const pad = fakePad(XBOX_MODE);
    at.plug(pad);
    at.press(pad, 7);
    pad.axes[3] = -0.6;
    at.run();
    at.heard();
    at.pads[0] = null;
    at.run();
    assert.deepEqual(at.heard(), ["rt up", "ry 0"]);
    assert.deepEqual(at.names.at(-1), []);
    at.run(100);
    assert.equal(at.waiting(), 0, "nothing left to read");
  } finally {
    at.close();
  }
});

test("a second pad lying still leaves the first one alone", () => {
  const at = page(ANDROID);
  try {
    const used = fakePad(XBOX_MODE);
    const idle = fakePad(OTHER_MODE, "", 1);
    at.plug(used);
    at.plug(idle);
    at.press(used, 0);
    used.axes[0] = 0.9;
    at.run();
    assert.deepEqual(at.heard(), ["south down", "lx 0.9"]);
    for (const drift of [0.01, -0.03, 0.04]) {
      idle.axes[0] = drift;
      at.run();
    }
    assert.deepEqual(at.heard(), []);
    // Either pad holds a button that both have pressed.
    at.press(idle, 0);
    at.run();
    at.press(used, 0, false);
    at.run();
    assert.deepEqual(at.heard(), []);
    at.press(idle, 0, false);
    at.run();
    assert.deepEqual(at.heard(), ["south up"]);
  } finally {
    at.close();
  }
});

test("a button held while Harbor is left counts again only once it was released", () => {
  const at = page(ANDROID);
  try {
    const pad = fakePad(XBOX_MODE);
    at.plug(pad);
    at.press(pad, 0);
    at.run();
    assert.deepEqual(at.heard(), ["south down"]);
    at.focus(false);
    at.run();
    assert.deepEqual(at.heard(), ["south up"]);
    at.press(pad, 1);
    at.run();
    at.focus(true);
    at.run(200);
    assert.deepEqual(at.heard(), [], "neither press was meant for Harbor");
    at.press(pad, 0, false);
    at.press(pad, 1, false);
    at.run();
    at.press(pad, 1);
    at.run();
    assert.deepEqual(at.heard(), ["east down"]);
  } finally {
    at.close();
  }
});

test("hiding the app releases at once and coming back starts reading again", () => {
  const at = page(ANDROID);
  try {
    const pad = fakePad(XBOX_MODE);
    at.plug(pad);
    at.press(pad, 15);
    at.run();
    at.heard();
    at.hide(true);
    assert.deepEqual(at.heard(), ["dright up"], "no frame comes while hidden");
    assert.equal(at.waiting(), 0);
    at.press(pad, 15, false);
    at.hide(false);
    at.run();
    at.press(pad, 13);
    at.run();
    assert.deepEqual(at.heard(), ["ddown down"]);
  } finally {
    at.close();
  }
});

test("an unused pad is read less often, and its next press still arrives", () => {
  const at = page(ANDROID);
  try {
    const pad = fakePad(XBOX_MODE);
    at.plug(pad);
    at.run(1000);
    const busy = at.reads();
    at.run(10_000);
    at.reads();
    at.run(1000);
    const idle = at.reads();
    assert.ok(busy > 50, `${busy} reads a second in use`);
    assert.ok(idle < busy / 2, `${idle} reads a second left alone`);
    at.press(pad, 0);
    at.run(60);
    assert.deepEqual(at.heard(), ["south down"]);
    at.reads();
    at.run(1000);
    assert.ok(at.reads() > 50, "in use again");
  } finally {
    at.close();
  }
});

test("the D-pad of a pad without a mapping is read from its hat axis", () => {
  const pad = fakePad("Arcade Stick (Vendor: 0f0d Product: 0088)", "", 0, 12, 10);
  const at = (value: number) => {
    pad.axes[9] = value;
    return hatButtons(pad);
  };
  assert.deepEqual(at(-1), ["dup"]);
  assert.deepEqual(at(-1 + 2 / 7), ["dup", "dright"]);
  assert.deepEqual(at(1), ["dup", "dleft"]);
  assert.deepEqual(at(1 / 7), ["ddown"]);
  assert.deepEqual(at(1.2857), [], "at rest");
  assert.deepEqual(at(0), [], "an axis that is no hat rests in the middle");
  assert.deepEqual(hatButtons({ ...pad, mapping: "standard", axes: [...pad.axes, 0] }), []);
});
