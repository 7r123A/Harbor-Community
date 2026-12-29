import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as chrome from "../src/lib/player-chrome.ts";
import * as profiles from "../src/lib/player-chrome-profiles.ts";
import * as iconFile from "../src/lib/player-icon-file.ts";
import * as seekStep from "../src/lib/seek-step.ts";
import * as bridge from "../src/lib/player/bridge.ts";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom";
import { withStorage, quotaStorage } from "./helpers/quota-storage.ts";

const translate = (key: string) => key;
const TRANSPORT = "src/components/player/transport";
const REAL = [
  "big-button",
  "stremio-btn",
  "custom-icon-renderer",
  "episode-nav-btn",
  "seek-step-btn",
  "draw-toggle",
  "download-button",
];
const children = ({ children }: { children: ReactNode }) => children;
const shared = {
  "@/lib/i18n": { t: translate, useT: () => translate },
  "@/lib/player-chrome": chrome,
  "@/lib/seek-step": seekStep,
  "@/lib/settings": { useSettings: () => ({ settings: {}, update() {} }) },
  "@/lib/settings/defaults": { DEFAULT: {} },
  "./hotkey-label": { withHotkey: (label: string) => label, KeyChips: () => null },
  "./tooltip": { Tooltip: children },
  "@/components/ThreeLiquidGlassSurface": { ThreeLiquidGlassSurface: children },
  "./extra-controls": { isExtraControl: () => false },
};
const loaded: Record<string, unknown> = { ...shared };
const load = (file: string) => evaluateModule(file, quietImports(loaded));
for (const name of REAL) loaded[`./${name}`] = load(`${TRANSPORT}/${name}.tsx`);
const { renderControl } = load(`${TRANSPORT}/control-renderer.tsx`);
const { RenderedStremioControl } = load(`${TRANSPORT}/control-renderer-stremio.tsx`);
const editor = evaluateModule(
  "src/views/settings/player-layout-panel/editor-mock-ctx.ts",
  quietImports({ "@/lib/player/bridge": bridge }),
);

type Options = {
  id: chrome.PlayerControlId;
  state?: string;
  icons?: chrome.CustomIconMap;
  ctx?: object;
};
const themes = {
  default: ({ id, state, icons, ctx }: Options) =>
    renderControl(id, { ...options(editor.buildDefaultCtx, id, state, icons), ...ctx }),
  stremio: ({ id, state, icons, ctx }: Options) =>
    createElement(RenderedStremioControl, {
      id,
      ctx: { ...options(editor.buildStremioCtx, id, state, icons), ...ctx },
    }),
};
function options(
  build: (o: object) => object,
  id: chrome.PlayerControlId,
  state?: string,
  customIcons?: chrome.CustomIconMap,
) {
  const mode = id === "dvr" ? "live" : id === "draw-toggle" ? "together" : "normal";
  return build({ mode, customIcons, previewStates: state ? { [id]: state } : undefined });
}
const html = (theme: keyof typeof themes, o: Options) =>
  renderToStaticMarkup(themes[theme](o) as ReactElement);

const MINE = "data:image/png;base64,bWluZQ==";
const NO_SEEK_BUTTONS = ["seek-back", "seek-forward"];

for (const theme of ["default", "stremio"] as const) {
  test(`${theme}: every icon that the editor offers is shown`, () => {
    for (const id of chrome.ICON_REPLACEABLE_CONTROLS) {
      if (theme === "stremio" && NO_SEEK_BUTTONS.includes(id)) continue;
      const states = chrome.controlStates(id);
      for (const state of states.length > 0 ? states : [undefined]) {
        const key = chrome.iconKey(id, state);
        assert.ok(html(theme, { id, state, icons: { [key]: MINE } }).includes(MINE), key);
      }
    }
  });

  test(`${theme}: drawing can be cleared and the others' drawings hidden`, () => {
    const shown = html(theme, { id: "draw-toggle", state: "active" });
    assert.equal(shown.match(/<button/g)?.length, 3);
    assert.equal(html(theme, { id: "draw-toggle" }).match(/<button/g)?.length, 1);
  });

  test(`${theme}: a running download can be stopped, not started again`, async () => {
    const pressed: string[] = [];
    const ctx = {
      onDownloadStart: () => pressed.push("start"),
      onDownloadCancel: () => pressed.push("cancel"),
    };
    await withDomPage(async ({ document, render, act }) => {
      await render(themes[theme]({ id: "download", state: "downloading", ctx }) as ReactElement);
      await act(() => document.querySelector("button")!.click());
    });
    assert.deepEqual(pressed, ["cancel"]);
  });

  test(`${theme}: the cast button says when it is connected`, () => {
    const icons = { "cast:connected": MINE };
    const cast = (castConnected: boolean) =>
      html(theme, { id: "cast", icons, ctx: { extras: { castConnected } } });
    assert.ok(cast(true).includes(MINE));
    assert.ok(!cast(false).includes(MINE));
  });
}

test("the Stremio layout has a fullscreen button", () => {
  assert.match(html("stremio", { id: "fullscreen" }), /<button/);
});

test("seek buttons keep the pictures with the seconds until another one is chosen", () => {
  const src = /src="([^"]+)"/.exec(html("default", { id: "seek-back" }))?.[1];
  assert.equal(src, "/player-icons/seek-back-10.png");
  assert.ok(existsSync(`public${src}`));
});

test("episode buttons follow their size, and stay in a narrow player", () => {
  for (const id of ["prev-episode", "next-episode"] as const) {
    const at = (variant: chrome.ControlVariant, tight = false) =>
      html("default", { id, ctx: { controlVariants: { [id]: variant }, tight } });
    assert.match(at("full"), /<span/);
    for (const iconOnly of [at("auto"), at("condensed"), at("full", true)]) {
      assert.match(iconOnly, /<button/);
      assert.doesNotMatch(iconOnly, /<span/);
    }
  }
});

test("a dropped picture that a layout cannot keep is refused at once", async () => {
  const said: string[] = [];
  const uploaded: string[] = [];
  const { IconUpload } = evaluateModule(
    "src/views/settings/player-layout-panel/icon-upload.tsx",
    quietImports({
      "@/lib/i18n": shared["@/lib/i18n"],
      "@/lib/dialog": { alertDialog: async (text: string) => void said.push(text) },
      "@/lib/player-icon-file": iconFile,
      "@/lib/player-icon-presets": { getIconPresets: () => [] },
    }),
  );
  await withDomPage(async ({ document, render, act }) => {
    const onUpload = (url: string) => uploaded.push(url);
    await render(createElement(IconUpload, { replaceable: true, onUpload, onReset() {} }));
    const target = document.querySelector("div")!.querySelector("div")!;
    const props = Object.entries(target).find(([key]) => key.startsWith("__reactProps$"))![1];
    for (const type of ["image/avif", "image/bmp", "image/x-icon", "text/html"]) {
      const files = [{ type, size: 100 }];
      await act(() => props.onDrop({ preventDefault() {}, dataTransfer: { files } }));
    }
  });
  assert.equal(said.length, 4);
  assert.deepEqual(uploaded, []);
});

test("one damaged layout does not take the others with it", () => {
  const storage = quotaStorage([], 5_000_000);
  withStorage(storage, () => {
    const config = chrome.readPlayerChromeConfig("default");
    for (const name of ["A", "B", "C"]) profiles.createProfile("default", name, config);
    const db = JSON.parse(storage.getItem(profiles.PROFILE_DB_KEY)!);
    db.profiles[1].config.controls = "broken";
    storage.setItem(profiles.PROFILE_DB_KEY, JSON.stringify(db));
    assert.deepEqual(
      profiles.listProfiles("default").map((p) => p.name),
      ["A", "B", "C"],
    );
  });
});
