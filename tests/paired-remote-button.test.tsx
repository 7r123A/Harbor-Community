import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import * as React from "react";
import { createRoot } from "react-dom/client";

const dom = new JSDOM("<main id='root'></main>", {
  url: "http://localhost:1420/",
  pretendToBeVisual: true,
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  CustomEvent: dom.window.CustomEvent,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  IS_REACT_ACT_ENVIRONMENT: true,
});
dom.window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  addEventListener() {},
  removeEventListener() {},
})) as unknown as typeof window.matchMedia;

const { idleSnapshot } = await import("../src/lib/remote/protocol.ts");
const { RemoteIcon } = await import("../src/views/mobile/dpad-remote.tsx");
const { SettingsProvider } = await import("../src/lib/settings.tsx");
const { default: PairedRemote } = await import("../src/views/mobile/paired-remote.tsx");

const ROOM = "--harbor-remote-button";
const rootStyle = () => dom.window.document.documentElement.style;

test("a remote icon takes the colour of its button", async () => {
  const host = dom.window.document.createElement("div");
  const root = createRoot(host);
  await React.act(async () => root.render(<RemoteIcon name="play" />));
  const icon = host.firstElementChild as HTMLElement;
  assert.equal(icon.style.backgroundColor.toLowerCase(), "currentcolor");
  assert.equal(host.querySelector("img"), null);
  await React.act(async () => root.unmount());
});

test("the minimized remote says what it is and makes room for itself", async () => {
  const link = {
    id: "pc",
    name: "Living room",
    request: async () => idleSnapshot(),
  } as unknown as Parameters<typeof PairedRemote>[0]["link"];
  const root = createRoot(dom.window.document.getElementById("root")!);
  await React.act(async () =>
    root.render(
      <SettingsProvider>
        <PairedRemote link={link} close={() => {}} />
      </SettingsProvider>,
    ),
  );
  assert.equal(rootStyle().getPropertyValue(ROOM), "");

  const back = dom.window.document.querySelector<HTMLElement>('[aria-label="Back"]')!;
  await React.act(async () => back.click());
  const button = dom.window.document.querySelector("[data-paired-remote-button]");
  assert.ok(button);
  assert.match(button.textContent ?? "", /Remote.*Living room/);
  assert.notEqual(rootStyle().getPropertyValue(ROOM), "");

  await React.act(async () => root.unmount());
  assert.equal(rootStyle().getPropertyValue(ROOM), "");
});
