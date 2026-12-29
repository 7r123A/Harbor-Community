import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { JSDOM } from "jsdom";
import {
  DEFAULT_DEFAULT_CONFIG,
  canTogglePhoneToolPin,
  controlsInSlot,
  hasPhoneTools,
  phonePlayerLayout,
  phoneToolList,
  readPlayerChromeConfig,
  togglePhoneToolPin,
  writePlayerChromeConfig,
  type PlayerChromeConfig,
  type PlayerControlId,
} from "../src/lib/player-chrome.ts";
import {
  PROFILE_DB_KEY,
  exportProfileJson,
  getActiveProfile,
  sanitizeConfig,
} from "../src/lib/player-chrome-profiles.ts";
import { applyPlatformLayout, readPlatformLayout } from "../src/lib/layout-sync/platform-layout.ts";
import { moveControlSlot } from "../src/views/settings/player-layout-panel/config-helpers.ts";

const dom = new JSDOM("<!doctype html><div id='root'></div>", {
  url: "http://localhost/",
  pretendToBeVisual: true,
});
for (const key of [
  "window",
  "document",
  "Node",
  "Element",
  "HTMLElement",
  "Event",
  "CustomEvent",
  "localStorage",
] as const) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    writable: true,
    value: key === "window" ? dom.window : dom.window[key],
  });
}
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PhoneTools } = await import("../src/components/player/transport/phone-tools.tsx");

const slotOf = (config: PlayerChromeConfig, id: PlayerControlId) =>
  config.controls.find((c) => c.id === id)?.slot;
const bar = (config: PlayerChromeConfig) => controlsInSlot(config, "bottom-right").map((c) => c.id);

/** The positions a phone saved before it had the panel. */
function savedBeforePanel(): PlayerChromeConfig {
  const { phoneTools: _new, ...config } = phonePlayerLayout(DEFAULT_DEFAULT_CONFIG);
  const top = ["stats", "screenshot", "gif-record", "clip-record", "pip"];
  return {
    ...config,
    controls: config.controls.map((c) => {
      const base = DEFAULT_DEFAULT_CONFIG.controls.find((b) => b.id === c.id)!;
      const at = top.indexOf(c.id);
      if (at >= 0) return { ...c, slot: "top-right", order: 100 + at * 10 };
      if (c.id === "shader-menu") return { ...c, slot: "bottom-right", order: 100 };
      return { ...c, slot: base.slot, order: base.order };
    }),
  };
}

test("a phone's bar starts with the core buttons and the panel has the rest", () => {
  const phone = phonePlayerLayout(DEFAULT_DEFAULT_CONFIG);
  assert.deepEqual(bar(phone), [
    "pick-another",
    "home-server-quality",
    "audio-menu",
    "subtitle-menu",
    "speed-menu",
  ]);
  const tools = phoneToolList(phone);
  assert.ok(tools.every((tool) => !tool.pinned));
  for (const id of ["cast", "volume", "stats", "pip", "edit-layout"] as const)
    assert.ok(
      tools.some((tool) => tool.id === id),
      id,
    );
  assert.ok(!tools.some((tool) => tool.id === "fullscreen" || tool.id === "aspect-menu"));
  assert.equal(phonePlayerLayout(phone), phone);
});

test("an untouched layout that was saved gets the panel, a changed one stays as it is", () => {
  const saved = savedBeforePanel();
  assert.deepEqual(
    phonePlayerLayout({ ...saved, options: { ...saved.options, timeFormat: "remaining" } }).options
      .timeFormat,
    "remaining",
  );
  assert.ok(hasPhoneTools(phonePlayerLayout(saved)));

  const changed = {
    ...saved,
    controls: saved.controls.map((c) => (c.id === "song-id" ? { ...c, hidden: true } : c)),
  };
  assert.equal(phonePlayerLayout(changed), changed);
  assert.ok(!hasPhoneTools(changed));
});

test("pinning puts a tool on the bar, keeps its place in the panel and survives saving", () => {
  const phone = phonePlayerLayout(DEFAULT_DEFAULT_CONFIG);
  const pinned = sanitizeConfig(
    JSON.parse(JSON.stringify(togglePhoneToolPin(phone, "cast"))),
    "default",
  );
  assert.equal(phonePlayerLayout(pinned), pinned);
  assert.equal(bar(pinned).at(-1), "cast");
  assert.deepEqual(
    phoneToolList(pinned).map((tool) => tool.id),
    phoneToolList(phone).map((tool) => tool.id),
  );
  assert.deepEqual(
    phoneToolList(pinned).filter((tool) => tool.pinned),
    [{ id: "cast", pinned: true }],
  );
  assert.deepEqual(togglePhoneToolPin(pinned, "cast").controls, phone.controls);
});

test("a phone layout opened on a computer shows its tools on the bar", () => {
  writePlayerChromeConfig("default", phonePlayerLayout(DEFAULT_DEFAULT_CONFIG));
  const desktop = readPlayerChromeConfig("default");
  assert.ok(!desktop.controls.some((c) => c.slot === "tools"));
  assert.ok(!hasPhoneTools(desktop));
  assert.equal(slotOf(desktop, "volume"), "bottom-left");
  assert.equal(slotOf(desktop, "cast"), "bottom-right");
  localStorage.clear();
});

test("older versions, which get the layout from storage, the account or a file, still see every tool", () => {
  const phone = phonePlayerLayout(DEFAULT_DEFAULT_CONFIG);
  writePlayerChromeConfig("default", phone);
  const active = getActiveProfile("default")!;
  const synced = readPlatformLayout();
  for (const text of [
    localStorage.getItem(PROFILE_DB_KEY)!,
    JSON.stringify(synced),
    exportProfileJson(active.id)!,
  ])
    assert.ok(!text.includes('"slot":"tools"') && !text.includes('"slot": "tools"'));
  assert.deepEqual(phoneToolList(active.config), phoneToolList(phone));

  localStorage.clear();
  applyPlatformLayout({ "player.default": synced["player.default"] });
  assert.deepEqual(phoneToolList(getActiveProfile("default")!.config), phoneToolList(phone));
  localStorage.clear();
});

test("a tool that somebody moves on an older version stays where they put it", () => {
  writePlayerChromeConfig("default", phonePlayerLayout(DEFAULT_DEFAULT_CONFIG));
  const old = JSON.parse(exportProfileJson(getActiveProfile("default")!.id)!).config;
  for (const control of old.controls) if (control.id === "cast") control.slot = "top-right";
  const back = sanitizeConfig(old, "default");
  assert.equal(slotOf(back, "cast"), "top-right");
  assert.equal(slotOf(back, "volume"), "tools");
  assert.equal(slotOf(back, "stats"), "tools");
  localStorage.clear();
});

test("the bar takes two pins, so it stays one row", () => {
  let config = phonePlayerLayout(DEFAULT_DEFAULT_CONFIG);
  for (const id of ["cast", "volume"] as const) {
    assert.ok(canTogglePhoneToolPin(config, id));
    config = togglePhoneToolPin(config, id);
  }
  // Five core buttons, one of them only for a home server, and the panel's own.
  assert.equal(bar(config).length, 7);
  assert.ok(!canTogglePhoneToolPin(config, "stats"));
  assert.ok(canTogglePhoneToolPin(config, "cast"));
  assert.ok(canTogglePhoneToolPin(togglePhoneToolPin(config, "cast"), "stats"));
});

test("the layout editor reaches the panel on a phone only", () => {
  const visit = (config: PlayerChromeConfig) => {
    const seen = new Set<string>();
    let cur = config;
    for (let i = 0; i < 8; i++) {
      cur = moveControlSlot(cur, "cast", 1);
      seen.add(slotOf(cur, "cast")!);
    }
    return seen;
  };
  assert.ok(visit(phonePlayerLayout(DEFAULT_DEFAULT_CONFIG)).has("tools"));
  assert.ok(!visit(DEFAULT_DEFAULT_CONFIG).has("tools"));
});

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

function mount(problem: string | null = null) {
  const log: string[] = [];
  root = createRoot(document.getElementById("root")!);
  const render = (open: boolean) =>
    act(() =>
      root!.render(
        createElement(PhoneTools, {
          tools: [
            { id: "cast", pinned: true },
            { id: "volume", pinned: false },
            { id: "stats", pinned: false },
          ],
          renderTool: (id: PlayerControlId) =>
            id === "stats"
              ? null
              : createElement(
                  "div",
                  null,
                  createElement("button", { "aria-label": id, onClick: () => log.push(id) }),
                  id === "volume" &&
                    createElement(
                      "div",
                      { "data-tool-popup": "" },
                      createElement("button", {
                        "aria-label": "mute",
                        onClick: () => log.push("mute"),
                      }),
                    ),
                ),
          visible: true,
          fadeClassName: "",
          open,
          onOpenChange: (next: boolean) => log.push(next ? "open" : "close"),
          onTogglePin: (id: PlayerControlId) => {
            log.push(`pin ${id}`);
            return problem;
          },
        }),
      ),
    );
  render(true);
  log.length = 0;
  const tile = (name: string) =>
    document.querySelector(`[aria-label="${name}"]`)!.closest<HTMLElement>("[data-player-tool]")!;
  return { log, render, tile };
}

const pointer = (el: Element, type: string, x = 0) => {
  const event = new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x });
  Object.defineProperty(event, "isPrimary", { value: true });
  act(() => void el.dispatchEvent(event));
};
const click = (el: Element) => act(() => (el as HTMLElement).click());
const wait = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));

test("a tap on a tool or its name uses it once and closes the panel", () => {
  const { log, tile } = mount();
  click(tile("cast").querySelector("button")!);
  assert.deepEqual(log, ["cast", "close"]);
  log.length = 0;
  click(tile("cast").querySelector("[data-player-tool-label]")!);
  assert.deepEqual(log, ["cast", "close"]);
});

test("a press inside a tool's own menu is not a press on the tool", async () => {
  const { log } = mount();
  const mute = document.querySelector('[aria-label="mute"]')!;
  pointer(mute, "pointerdown");
  await wait(520);
  pointer(mute, "pointerup");
  click(mute);
  assert.deepEqual(log, ["mute"]);
});

test("holding a tool pins it without using it, and scrolling does not pin", async () => {
  const { log, tile } = mount();
  const button = tile("cast").querySelector("button")!;
  pointer(button, "pointerdown");
  await wait(520);
  pointer(button, "pointerup");
  click(button);
  assert.deepEqual(log, ["pin cast"]);

  log.length = 0;
  pointer(button, "pointerdown");
  pointer(button, "pointermove", 30);
  await wait(520);
  assert.deepEqual(log, []);
});

test("closing the panel keeps the tools, so a menu one opened stays", () => {
  const { render } = mount();
  const before = document.querySelector('[data-player-tool] [aria-label="volume"]');
  render(false);
  assert.equal(document.querySelector('[data-player-tool] [aria-label="volume"]'), before);
  assert.equal(document.querySelector("[data-player-tools-dim]"), null);
});

test("after Edit a tap pins, and a pin that did not work says why", () => {
  const { log, render, tile } = mount("no room");
  const edit = document.querySelector<HTMLElement>("[data-player-tools-panel] [aria-pressed]")!;
  click(edit);
  click(tile("cast").querySelector("button")!);
  click(tile("volume").querySelector("[data-player-tool-label]")!);
  assert.deepEqual(log, ["pin cast", "pin volume"]);
  const status = () => document.querySelector('[role="status"]')!.textContent;
  assert.equal(status(), "no room");

  render(false);
  render(true);
  assert.notEqual(status(), "no room");
  log.length = 0;
  click(tile("cast").querySelector("button")!);
  assert.deepEqual(log, ["cast", "close"]);
});
