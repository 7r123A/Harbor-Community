import "./_localstorage-stub.ts";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import {
  CONTROL_META,
  DEFAULT_DEFAULT_CONFIG,
  iconKey,
  type CustomIconMap,
  type PlayerControlId,
} from "../src/lib/player-chrome.ts";
import { getIconPresets } from "../src/lib/player-icon-presets.ts";
import {
  createProfile,
  exportProfileJson,
  getActiveProfile,
  importProfileJson,
  updateActiveProfileConfig,
} from "../src/lib/player-chrome-profiles.ts";

const presetIcons: CustomIconMap = {};
for (const id of Object.keys(CONTROL_META) as PlayerControlId[]) {
  for (const preset of getIconPresets(id)) {
    for (const [state, url] of Object.entries(preset.icons)) {
      presetIcons[iconKey(id, state === "default" ? undefined : state)] = url;
    }
  }
}

const savedIcons = (customIcons: CustomIconMap) => {
  const saved = updateActiveProfileConfig("default", { ...DEFAULT_DEFAULT_CONFIG, customIcons });
  assert.equal(saved.ok, true);
  return getActiveProfile("default")?.config.customIcons;
};

test("every built-in icon preset survives saving and reading a layout", () => {
  assert.ok(Object.keys(presetIcons).length > 0);
  assert.deepEqual(savedIcons(presetIcons), presetIcons);
});

test("built-in icon presets survive exporting and importing a layout", () => {
  const created = createProfile("default", "Fixture", {
    ...DEFAULT_DEFAULT_CONFIG,
    customIcons: presetIcons,
  });
  assert.ok(created.ok);
  const imported = importProfileJson(exportProfileJson(created.profile.id)!);
  assert.ok(imported.ok);
  assert.deepEqual(imported.profile.config.customIcons, presetIcons);
});

test("uploaded images are kept and anything that is not an image is dropped", () => {
  const kept = {
    "seek-back": "data:image/png;base64,iVBORw0KGgo=",
    "seek-forward": "data:image/svg+xml;base64,PHN2Zy8+",
    "next-episode": "data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E",
  };
  assert.deepEqual(savedIcons(kept), kept);
  for (const url of [
    "https://example.test/icon.svg",
    "data:text/html,%3Cb%3Ex%3C%2Fb%3E",
    "data:image/svg+xml",
    "data:image/svg+xmlx,%3Csvg%2F%3E",
    "data:,image/png",
    "javascript:alert(1)",
    "data:image/avif;base64,AAAA",
    "data:image/png;base64,",
    "data:image/svg+xml, ",
  ]) {
    assert.deepEqual(savedIcons({ "seek-back": url }), {}, url);
  }
});

test("a drawing with a plain # in it is kept whole", () => {
  const url = `data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" fill="#fff"/>`;
  assert.deepEqual(savedIcons({ "seek-back": url }), { "seek-back": url.replace("#", "%23") });
  const base64 = "data:image/svg+xml;base64,PHN2Zy8+";
  assert.deepEqual(savedIcons({ "seek-back": base64 }), { "seek-back": base64 });
});

test("only names of real buttons and their states are kept", () => {
  const icon = "data:image/png;base64,iVBORw0KGgo=";
  const keys = ["toString", "play-pause:", "play-pause:playing:x", "play-pause:old", "back:idle"];
  assert.deepEqual(savedIcons(Object.fromEntries(keys.map((key) => [key, icon]))), {});
  const controls = [
    { id: "toString", slot: "top-left", order: 0 },
    { id: "back", slot: "top-right", order: 1 },
    { id: "back", slot: "top-left", order: 2 },
  ] as never;
  assert.ok(updateActiveProfileConfig("default", { ...DEFAULT_DEFAULT_CONFIG, controls }).ok);
  const saved = getActiveProfile("default")!.config.controls;
  assert.deepEqual(
    saved.filter((c) => c.id === "back"),
    [{ id: "back", slot: "top-right", order: 1 }],
  );
  assert.equal(saved.length, new Set(DEFAULT_DEFAULT_CONFIG.controls.map((c) => c.id)).size);
});

test("a layout file with a huge picture is refused, one with a damaged list is read", () => {
  const importIcon = (chars: number) => {
    const customIcons = { back: `data:image/png;base64,${"A".repeat(chars)}` };
    return importProfileJson(JSON.stringify({ config: { controls: [], customIcons } }));
  };
  assert.equal(importIcon(349_000).ok, true, "the largest upload");
  assert.equal(importIcon(400_000).ok, false);
  assert.equal(importProfileJson(JSON.stringify({ config: { controls: "x" } })).ok, true);
});
