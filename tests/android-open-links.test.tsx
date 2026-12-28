import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";

const { onDeepLinkOpen, startDeepLinkBridge } = await import("@/lib/deep-link");

test("a link opens its title on Android, at the start and while Harbor runs", async () => {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { userAgent: "Mozilla/5.0 (Linux; Android 16; Pixel 9) Mobile", language: "en" },
  });
  let link: string | undefined = "harbor://detail/series/tt0000001";
  let callback = 0;
  Object.assign(window, {
    __TAURI_OS_PLUGIN_INTERNALS__: { platform: "android" },
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
    __TAURI_INTERNALS__: {
      transformCallback: () => ++callback,
      unregisterCallback() {},
      invoke: async (command: string, args: { request?: { action: string } }) => {
        if (command === "plugin:event|listen") return 1;
        if (command !== "android_system" || args.request?.action !== "link") return null;
        const url = link;
        link = undefined;
        return url ? { url } : {};
      },
    },
  });
  const opened: string[] = [];
  const settle = () => new Promise((done) => setTimeout(done, 30));

  // In this order, as the app does it.
  const stop = await startDeepLinkBridge();
  const stopOpen = onDeepLinkOpen(({ type, id }) => opened.push(`${type} ${id}`));
  await settle();
  assert.deepEqual(opened, ["series tt0000001"]);

  link = "stremio:///detail/movie/tt0000002";
  window.dispatchEvent(new window.Event("harbor:android-link"));
  await settle();
  window.dispatchEvent(new window.Event("harbor:android-link"));
  await settle();
  assert.deepEqual(opened, ["series tt0000001", "movie tt0000002"], "each link once");

  stop();
  link = "harbor://detail/movie/tt0000003";
  window.dispatchEvent(new window.Event("harbor:android-link"));
  await settle();
  assert.equal(opened.length, 2);
  stopOpen();
});
