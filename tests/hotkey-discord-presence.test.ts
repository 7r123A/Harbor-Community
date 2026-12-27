// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import * as hotkeys from "../src/lib/hotkeys.ts";
import { hookHarness } from "./helpers/hook-harness";

function keyEvent(key: string, init: Record<string, unknown> = {}) {
  return {
    key,
    code: "",
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    repeat: false,
    isComposing: false,
    target: null,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    ...init,
  };
}

type Choice = {
  discordRichPresence: boolean;
  discordPresenceOff: boolean;
  discordPlaybackPresence: boolean;
  discordMusicPresence: boolean;
  discordReadingPresence: boolean;
};

function setup(
  options: {
    settings?: Partial<Choice & { hotkeys: Record<string, string> }>;
    author?: { id: string; discordPresence: { name: string } | null } | null;
  } = {},
) {
  let settings = {
    discordRichPresence: false,
    discordPresenceOff: false,
    discordPlaybackPresence: true,
    discordMusicPresence: true,
    discordReadingPresence: true,
    hotkeys: {} as Record<string, string>,
    ...options.settings,
  };
  const updates: Partial<Choice & { hotkeys: Record<string, string> }>[] = [];
  const toasts: string[] = [];
  const listeners = new Set<(event: ReturnType<typeof keyEvent>) => void>();
  const fakeWindow = {
    addEventListener(type: string, fn: (event: ReturnType<typeof keyEvent>) => void) {
      if (type === "keydown") listeners.add(fn);
    },
    removeEventListener(type: string, fn: (event: ReturnType<typeof keyEvent>) => void) {
      if (type === "keydown") listeners.delete(fn);
    },
  };
  const h = hookHarness(
    "src/lib/discord/use-discord-hotkey.ts",
    "useDiscordHotkey",
    {
      "@/components/lists/list-toast": { emitListToast: (text: string) => toasts.push(text) },
      "@/lib/i18n": { useT: () => (key: string) => key },
      "@/lib/hotkeys": { ...hotkeys, shouldHandleGlobalKeyboardEvent: () => true },
      "@/lib/settings": {
        useSettings: () => ({
          settings,
          update: (patch: Partial<Choice & { hotkeys: Record<string, string> }>) => {
            updates.push(patch);
            settings = { ...settings, ...patch };
          },
        }),
      },
      "./account-link": {
        discordCardOn: (s: Choice, author: typeof options.author) =>
          s.discordRichPresence || (!s.discordPresenceOff && !!author?.discordPresence),
        discordCardChoice: (on: boolean) => ({
          discordRichPresence: on,
          discordPresenceOff: !on,
        }),
        useHarborAuthor: () => options.author ?? null,
      },
    },
    { window: fakeWindow },
  );
  const press = (event: ReturnType<typeof keyEvent>) => {
    for (const fn of listeners) fn(event);
  };
  return { h, updates, toasts, press };
}

test("the Discord section shares keys and defaults to Ctrl+Shift+D and 1-3", () => {
  const event = keyEvent("d", { ctrlKey: true, shiftKey: true });
  assert.equal(
    hotkeys.findHotkeyMatch(event as KeyboardEvent, {}, "Discord Rich Presence"),
    "discordPresence",
  );
  assert.equal(hotkeys.findHotkeyMatch(event as KeyboardEvent, {}, "Global"), null);
  assert.equal(hotkeys.sharesKeys("Discord Rich Presence", "Global"), true);
  assert.equal(hotkeys.sharesKeys("Discord Rich Presence", "Player"), true);
  for (const [id, binding, digit] of [
    ["discordPlayback", "ctrl+shift+1", "1"],
    ["discordMusic", "ctrl+shift+2", "2"],
    ["discordReading", "ctrl+shift+3", "3"],
  ] as const) {
    assert.equal(hotkeys.HOTKEY_MAP[id].scope, "Discord Rich Presence");
    assert.equal(hotkeys.HOTKEY_MAP[id].defaultBinding, binding);
    assert.equal(hotkeys.HOTKEY_MAP[id].group, "Presence");
    assert.equal(
      hotkeys.findHotkeyMatch(
        keyEvent(digit, { code: `Digit${digit}`, ctrlKey: true, shiftKey: true }) as KeyboardEvent,
        {},
        "Discord Rich Presence",
      ),
      id,
    );
  }
  assert.equal(hotkeys.HOTKEY_MAP.discordPresence.defaultBinding, "ctrl+shift+d");
});

test("the master shortcut toggles Discord Rich Presence and shows a toast", () => {
  const app = setup();
  app.h.render();
  const press = keyEvent("d", { ctrlKey: true, shiftKey: true });
  app.press(press);
  assert.equal(press.defaultPrevented, true);
  assert.deepEqual(app.updates, [{ discordRichPresence: true, discordPresenceOff: false }]);
  assert.deepEqual(app.toasts, ["Discord Rich Presence: On"]);

  app.h.render();
  app.press(keyEvent("d", { ctrlKey: true, shiftKey: true }));
  assert.deepEqual(app.updates.at(-1), { discordRichPresence: false, discordPresenceOff: true });
  assert.equal(app.toasts.at(-1), "Discord Rich Presence: Off");

  app.press(keyEvent("x"));
  app.press(keyEvent("d", { ctrlKey: true, shiftKey: true, repeat: true }));
  assert.equal(app.updates.length, 2);
  assert.equal(app.toasts.length, 2);
});

test("default Ctrl+Shift+1-3 toggle playback, music and reading presence", () => {
  const app = setup();
  app.h.render();
  for (const [digit, patch, toast] of [
    ["1", { discordPlaybackPresence: false }, "Playback presence: Off"],
    ["2", { discordMusicPresence: false }, "Music presence: Off"],
    ["3", { discordReadingPresence: false }, "Reading presence: Off"],
  ] as const) {
    app.press(keyEvent(digit, { code: `Digit${digit}`, ctrlKey: true, shiftKey: true }));
    assert.deepEqual(app.updates.at(-1), patch);
    assert.equal(app.toasts.at(-1), toast);
    app.h.render();
  }
  assert.equal(app.updates.length, 3);
});

test("customized playback, music and reading shortcuts toggle their own presence", () => {
  const app = setup({
    settings: {
      hotkeys: {
        discordPlayback: "ctrl+alt+1",
        discordMusic: "ctrl+alt+2",
        discordReading: "ctrl+alt+3",
      },
    },
  });
  app.h.render();
  app.press(keyEvent("1", { code: "Digit1", ctrlKey: true, altKey: true }));
  assert.deepEqual(app.updates.at(-1), { discordPlaybackPresence: false });
  assert.equal(app.toasts.at(-1), "Playback presence: Off");

  app.h.render();
  app.press(keyEvent("2", { code: "Digit2", ctrlKey: true, altKey: true }));
  assert.deepEqual(app.updates.at(-1), { discordMusicPresence: false });
  assert.equal(app.toasts.at(-1), "Music presence: Off");

  app.h.render();
  app.press(keyEvent("3", { code: "Digit3", ctrlKey: true, altKey: true }));
  assert.deepEqual(app.updates.at(-1), { discordReadingPresence: false });
  assert.equal(app.toasts.at(-1), "Reading presence: Off");

  app.h.render();
  app.press(keyEvent("1", { code: "Digit1", ctrlKey: true, altKey: true }));
  assert.deepEqual(app.updates.at(-1), { discordPlaybackPresence: true });
  assert.equal(app.toasts.at(-1), "Playback presence: On");
  assert.equal(app.updates.length, 4);
  assert.equal(app.toasts.length, 4);
});

test("a linked account can be turned off and custom bindings replace the defaults", () => {
  const linked = { id: "a", discordPresence: { name: "sam" } };
  const app = setup({
    settings: { hotkeys: { discordPresence: "ctrl+alt+x" } },
    author: linked,
  });
  app.h.render();
  app.press(keyEvent("d", { ctrlKey: true, shiftKey: true }));
  assert.equal(app.updates.length, 0);

  app.press(keyEvent("x", { ctrlKey: true, altKey: true }));
  assert.deepEqual(app.updates, [{ discordRichPresence: false, discordPresenceOff: true }]);
  assert.deepEqual(app.toasts, ["Discord Rich Presence: Off"]);
});
