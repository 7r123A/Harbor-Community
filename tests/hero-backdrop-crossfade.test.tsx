// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
// @ts-expect-error jsdom has no types here.
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

async function setup() {
  const dom = new JSDOM("<main></main>", { url: "http://localhost/" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    localStorage: dom.window.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { HeroBackdrop } = await import("../src/components/hero-backdrop.tsx");
  const main = dom.window.document.querySelector("main")!;
  const root = createRoot(main);
  const shows = (name: string) => main.querySelector(`img[src*="${name}"]`) !== null;
  const wait = (ms: number) => act(async () => new Promise<void>((r) => setTimeout(r, ms)));
  const load = async (name: string) => {
    const next = main.querySelector(`img[src*="${name}"]`)!;
    Object.defineProperties(next, {
      naturalWidth: { value: 1920 },
      naturalHeight: { value: 1080 },
    });
    await act(async () => next.dispatchEvent(new dom.window.Event("load")));
  };
  return { HeroBackdrop, root, main, dom, shows, wait, load };
}

test("the old backdrop stays under the new one until its fade is over", async () => {
  const { HeroBackdrop, root, shows, wait, load } = await setup();
  await act(async () => root.render(<HeroBackdrop url="https://art.test/old.jpg" />));
  await act(async () => root.render(<HeroBackdrop url="https://art.test/new.jpg" />));
  await load("new");
  await wait(100);
  assert.ok(shows("old") && shows("new"), "both are drawn during the fade");
  await wait(900);
  assert.ok(!shows("old") && shows("new"), "the old one is dropped afterwards");
  await act(async () => root.unmount());
});

test("starting and rotating the detail carousel keeps visible artwork through delayed and failed loads", async () => {
  const { HeroBackdrop, root, main, dom, shows, wait, load } = await setup();
  const pool = ["first", "broken", "last"].map((name) => `https://art.test/${name}.jpg`);
  const rotate = (index: number) =>
    act(async () => root.render(<HeroBackdrop url={pool[index]} fallbacks={pool} cycling />));
  await act(async () => root.render(<HeroBackdrop url="https://art.test/catalog.jpg" />));
  await load("catalog");
  const catalog = main.querySelector("img");
  await rotate(0);
  assert.equal(main.querySelector("img"), catalog);
  await load("first");
  await wait(900);
  assert.ok(shows("catalog"), "the carousel fade lasts longer than the standard fade");
  await wait(450);
  assert.ok(!shows("catalog") && shows("first"));
  await rotate(1);
  const broken = main.querySelector('img[src*="broken"]')!;
  await act(async () => broken.dispatchEvent(new dom.window.Event("error")));
  assert.ok(shows("first"));
  await rotate(2);
  assert.ok(!shows("broken") && shows("first") && shows("last"));
  await load("last");
  await wait(1350);
  assert.ok(!shows("first") && shows("last"));
  await act(async () => root.unmount());
});
