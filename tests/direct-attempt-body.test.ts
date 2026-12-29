// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { isDirectHostDemoted, resetDirectHostPolicy } from "../src/lib/direct-host-policy.ts";

const SIMKL = "https://api.simkl.com/sync/activities";
const TMDB = "https://api.themoviedb.org/3/movie/1";
const CREDENTIALS = { Authorization: "Bearer token", "simkl-api-key": "key" };
const NATIVE = { status: 200, ok: true, body: "native", contentType: "text/plain", headers: {} };
const BLOCK_PAGE = {
  ...NATIVE,
  status: 403,
  ok: false,
  body: "<title>Attention Required! | Cloudflare</title>",
  headers: { "content-type": "text/html; charset=UTF-8" },
};

type Setup = {
  webview: (signal: AbortSignal) => Promise<Response>;
  native?: () => unknown;
};

const settle = async () => {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
};

async function desktop(t: any, { webview, native = () => NATIVE }: Setup) {
  const globals = globalThis as any;
  const before = { window: globals.window, fetch: globals.fetch };
  t.after(() => Object.assign(globals, before));
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  resetDirectHostPolicy();
  const nativeArgs: Record<string, unknown>[] = [];
  globals.fetch = (_url: string, init: RequestInit) => webview(init.signal!);
  globals.window = {
    __TAURI_INTERNALS__: {
      invoke: async (_command: string, { args }: { args: Record<string, unknown> }) => {
        nativeArgs.push(args);
        return native();
      },
      transformCallback: () => 0,
    },
    location: { hostname: "tauri.localhost", protocol: "http:" },
    addEventListener: () => {},
  };
  const mod = await import(`../src/lib/safe-fetch.ts?direct-body=${Math.random()}`);
  return { ...(mod as typeof import("../src/lib/safe-fetch.ts")), nativeArgs };
}

/** A response whose headers arrive at once, and its body when the test says so. */
function slowBody(signal: AbortSignal) {
  let body!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => void (body = controller),
  });
  signal.addEventListener("abort", () => body.error(new DOMException("Aborted", "AbortError")));
  const send = (text: string) => body.enqueue(new TextEncoder().encode(text));
  return { response: new Response(stream), send, body };
}

test("a body that stalls after the headers goes to the native bridge", async (t: any) => {
  const { safeFetch } = await desktop(t, {
    webview: async (signal) => slowBody(signal).response,
  });
  const text = safeFetch(TMDB).then((res) => res.text());
  await settle();
  t.mock.timers.tick(12_000);
  assert.equal(await text, "native");
});

test("a slow body that keeps coming is not cut off", async (t: any) => {
  let sender!: ReturnType<typeof slowBody>;
  const { safeFetch, nativeArgs } = await desktop(t, {
    webview: async (signal) => (sender = slowBody(signal)).response,
  });
  const text = safeFetch(SIMKL, { headers: CREDENTIALS }).then((res) => res.text());
  for (const part of ["a", "b", "c", "d", "e", "f"]) {
    await settle();
    t.mock.timers.tick(9_000);
    sender.send(part);
  }
  await settle();
  sender.body.close();
  assert.equal(await text, "abcdef");
  assert.equal(nativeArgs.length, 0);
});

test("a body that never ends is given up without asking the native bridge", async (t: any) => {
  let sender!: ReturnType<typeof slowBody>;
  let signal!: AbortSignal;
  const { safeFetch, nativeArgs } = await desktop(t, {
    webview: async (given) => (sender = slowBody((signal = given))).response,
  });
  const request = assert.rejects(safeFetch(SIMKL, { headers: CREDENTIALS }), {
    name: "TimeoutError",
  });
  for (let minutes = 0; minutes < 10 && !signal?.aborted; minutes += 1 / 6) {
    await settle();
    sender.send("x");
    await settle();
    t.mock.timers.tick(10_000);
  }
  await request;
  assert.equal(signal.aborted, true, "the download stops as well");
  assert.equal(nativeArgs.length, 0);
});

test("a body that breaks late leaves the native bridge its time", async (t: any) => {
  let sender!: ReturnType<typeof slowBody>;
  const { safeFetch, nativeArgs } = await desktop(t, {
    webview: async (signal) => (sender = slowBody(signal)).response,
  });
  const text = safeFetch(TMDB).then((res) => res.text());
  for (let i = 0; i < 6; i += 1) {
    await settle();
    t.mock.timers.tick(9_000);
    sender.send("x");
  }
  await settle();
  sender.body.error(new TypeError("network error"));
  assert.equal(await text, "native");
  assert.equal(nativeArgs[0].timeoutMs, 30_000);
});

test("a WebView that ignores the abort does not hold up the native bridge", async (t: any) => {
  const { safeFetch } = await desktop(t, { webview: () => new Promise(() => {}) });
  const text = safeFetch(TMDB).then((res) => res.text());
  await settle();
  t.mock.timers.tick(12_000);
  assert.equal(await text, "native");
});

test("the caller can cancel while the body is on its way", async (t: any) => {
  let signal!: AbortSignal;
  const { safeFetch } = await desktop(t, {
    webview: async (given) => slowBody((signal = given)).response,
  });
  const caller = new AbortController();
  const request = safeFetch(TMDB, { signal: caller.signal });
  await settle();
  caller.abort();
  await assert.rejects(request, { name: "AbortError" });
  assert.equal(signal.aborted, true, "the download stops as well");
});

test("a status without a body stays without one", async (t: any) => {
  const { safeFetch } = await desktop(t, {
    webview: async () => new Response(null, { status: 204, headers: { "x-fixture": "kept" } }),
  });
  const res = await safeFetch(SIMKL, { method: "DELETE", headers: CREDENTIALS });
  assert.equal(res.status, 204);
  assert.equal(res.body, null);
  assert.equal(res.headers.get("x-fixture"), "kept");
});

test("being offline does not keep a host off its direct way afterwards", async (t: any) => {
  const { safeFetch } = await desktop(t, {
    webview: async () => {
      throw new TypeError("Failed to fetch");
    },
    native: () => {
      throw new Error("send: offline");
    },
  });
  for (let i = 0; i < 3; i += 1) {
    await assert.rejects(safeFetch(SIMKL, { headers: CREDENTIALS }), /offline/);
  }
  assert.equal(isDirectHostDemoted("api.simkl.com"), false);
});

test("a dropped Simkl request reads as one, not as a refusal of the account", async (t: any) => {
  const { safeFetch } = await desktop(t, {
    webview: async () => {
      throw new TypeError("Failed to fetch");
    },
    native: () => BLOCK_PAGE,
  });
  for (let i = 0; i < 3; i += 1) {
    await assert.rejects(safeFetch(SIMKL, { headers: CREDENTIALS }), /Failed to fetch/);
  }
  assert.equal(isDirectHostDemoted("api.simkl.com"), false);
});

test("a stalled Simkl request does not read as cancelled by the caller", async (t: any) => {
  const { safeFetch } = await desktop(t, {
    webview: async (signal) => slowBody(signal).response,
    native: () => BLOCK_PAGE,
  });
  const request = assert.rejects(safeFetch(SIMKL, { headers: CREDENTIALS }), {
    name: "TimeoutError",
  });
  await settle();
  t.mock.timers.tick(12_000);
  await request;
});

test("the ratings import fails on a stalled answer instead of ending as cancelled", async (t: any) => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => Object.defineProperty(globalThis, "localStorage", storage ?? { value: undefined }));
  const session = JSON.stringify({ accessToken: "token" });
  const localStorage = { getItem: () => session, setItem() {}, removeItem() {} };
  Object.defineProperty(globalThis, "localStorage", { value: localStorage, configurable: true });
  await desktop(t, {
    webview: async (signal) => slowBody(signal).response,
    native: () => BLOCK_PAGE,
  });
  const { simklSource } = await import("../src/lib/ratings/import/sources/simkl.ts");
  const failure = simklSource
    .fetchRatings({} as any, () => {})
    .then(
      () => assert.fail("a stalled import must not succeed"),
      (error: Error) => error,
    );
  await settle();
  t.mock.timers.tick(12_000);
  const error = await failure;
  assert.notEqual(error.name, "AbortError");
  assert.equal((error.cause as Error)?.name, "TimeoutError");
  assert.doesNotMatch(error.message, /api\.simkl\.com/);
});

for (const method of ["GET", "POST"]) {
  test(`a Simkl ${method} after two dropped writes gets the API's answer`, async (t: any) => {
    let online = false;
    const { safeFetch, nativeArgs } = await desktop(t, {
      webview: async () => {
        if (!online) throw new TypeError("Failed to fetch");
        return new Response("api");
      },
      native: () => BLOCK_PAGE,
    });
    const write = { method: "POST", headers: CREDENTIALS, body: "{}" };
    for (let i = 0; i < 2; i += 1) await assert.rejects(safeFetch(SIMKL, write), /Failed to fetch/);
    assert.equal(isDirectHostDemoted("api.simkl.com"), true);

    online = true;
    const init = method === "GET" ? { headers: CREDENTIALS } : write;
    assert.equal(await (await safeFetch(SIMKL, init)).text(), "api");
    await safeFetch(SIMKL, init);
    assert.equal(nativeArgs.length, 1, "the blocked way is not tried again");
  });
}

test("the address after a redirect is passed on, as the native bridge does", async (t: any) => {
  const { safeFetch, FINAL_URL_HEADER } = await desktop(t, {
    webview: async () =>
      Object.defineProperty(new Response("moved"), "url", { value: `${TMDB}?moved` }),
  });
  const res = await safeFetch(TMDB);
  assert.equal(res.headers.get(FINAL_URL_HEADER), `${TMDB}?moved`);
});

test("the native bridge gets the time that is left of the caller's own limit", async (t: any) => {
  const { safeFetchWithTimeout, nativeArgs } = await desktop(t, {
    webview: async (signal) => slowBody(signal).response,
  });
  const request = safeFetchWithTimeout(TMDB, undefined, 60_000);
  await settle();
  t.mock.timers.tick(12_000);
  await request;
  assert.equal(nativeArgs[0].timeoutMs, 53_000);
});
