import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";

const { onDeepLinkInstall, onDeepLinkOpen, startDeepLinkBridge } = await import("@/lib/deep-link");
const { linkRefusal } = await import("@/lib/link-refusal");

const settle = () => new Promise((done) => setTimeout(done, 30));

/** Android's side: it keeps links until the page asks, and gives each one once. */
function android(...links: string[]) {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { userAgent: "Mozilla/5.0 (Linux; Android 16; Pixel 9) Mobile", language: "en" },
  });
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
        return { urls: links.splice(0) };
      },
    },
  });
  return (...more: string[]) => {
    links.push(...more);
    window.dispatchEvent(new window.Event("harbor:android-link"));
    return settle();
  };
}

test("a link opens its title on Android, at the start and while Harbor runs", async () => {
  const send = android("harbor://detail/series/tt0000001");
  const opened: string[] = [];

  // In this order, as the app does it.
  const stop = await startDeepLinkBridge();
  const stopOpen = onDeepLinkOpen(({ type, id }) => opened.push(`${type} ${id}`));
  await settle();
  assert.deepEqual(opened, ["series tt0000001"]);

  await send("stremio:///detail/movie/tt0000002");
  await send();
  assert.deepEqual(opened, ["series tt0000001", "movie tt0000002"], "each link once");

  stop();
  await send("harbor://detail/movie/tt0000003");
  assert.equal(opened.length, 2);
  stopOpen();
});

test("links that came while Harbor was loading all open, and a broken one does not stop the next", async () => {
  android(
    "harbor://detail/movie/tt0000001",
    "harbor://detail/movie/%E0%A4%A",
    "harbor://detail/series/tt0000002/tt0000002:1:5",
  );
  const opened: string[] = [];
  let failed = 0;
  const stop = await startDeepLinkBridge(() => (failed += 1));
  const stopOpen = onDeepLinkOpen(({ id, videoId }) => opened.push(videoId ?? id));
  await settle();
  assert.deepEqual(opened, ["tt0000001", "tt0000002:1:5"]);
  assert.equal(failed, 1);
  stop();
  stopOpen();
});

test("an add-on's Install link follows the switch for Stremio links", async () => {
  const send = android();
  const installs: string[] = [];
  let failed = 0;
  const stop = await startDeepLinkBridge(() => (failed += 1));
  const stopInstall = onDeepLinkInstall((url) => installs.push(url));
  const link = "stremio://addon.example/manifest.json";
  try {
    window.__harborStremioDeeplink = true;
    await send(link);
    assert.deepEqual([installs, failed], [[link], 0]);
    window.__harborStremioDeeplink = false;
    await send(link);
    assert.deepEqual([installs, failed], [[link], 1], "and says that it did not open");
  } finally {
    delete window.__harborStremioDeeplink;
    stop();
    stopInstall();
  }
});

test("a child's profile opens no link, and a TV none that Big Picture would cover", () => {
  const adult = { kid: false, coveredOnTv: false };
  assert.equal(linkRefusal("title", adult), null);
  assert.equal(linkRefusal("page", adult), null);
  assert.ok(linkRefusal("title", { ...adult, kid: true }));
  assert.ok(linkRefusal("page", { ...adult, kid: true }));
  assert.equal(linkRefusal("title", { ...adult, coveredOnTv: true }), null);
  assert.ok(linkRefusal("page", { ...adult, coveredOnTv: true }));
});
