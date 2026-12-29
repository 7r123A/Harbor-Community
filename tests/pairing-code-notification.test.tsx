import assert from "node:assert/strict";
import test, { beforeEach, mock } from "node:test";
import { act, draw } from "./helpers/picker-dom.tsx";

const PEER = { id: "phone", name: "My\nphone", platform: "android", version: "1" };
const sent: { title: string; body: string; deepLink: string | null }[] = [];
let permission: boolean | null = true;
let focused = false;
let shown = 0;
const events = new Map<string, (event: { payload: string }) => void>();
const callbacks: ((event: { payload: string }) => void)[] = [];

Object.defineProperty(document, "hasFocus", { value: () => focused });
Object.defineProperty(window.navigator, "userAgent", { value: "Windows NT 10.0" });
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true });
Object.assign(globalThis, { isTauri: true });
Object.assign(window, {
  isTauri: true,
  __TAURI_OS_PLUGIN_INTERNALS__: { platform: "windows" },
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback: (run: (event: { payload: string }) => void) => callbacks.push(run) - 1,
    unregisterCallback() {},
    invoke: async (command: string, args: any) => {
      if (command === "plugin:event|listen") events.set(args.event, callbacks[args.handler]);
      if (command === "plugin:notification|is_permission_granted") return permission;
      if (command === "send_clickable_notification") sent.push(args);
      if (command === "plugin:window|show") shown += 1;
      return null;
    },
  },
});

const { PlayOnHostPairDialog } = await import("@/components/play-on-host-pair");
const { hostPairing } = await import("@/lib/remote/play-on-route");
const { startDeepLinkBridge } = await import("@/lib/deep-link");

const settle = async () => {
  for (let i = 0; i < 20; i++) await act(() => new Promise((done) => setImmediate(done)));
};

// One clock for all tests: the pairing keeps the one it was made with.
mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1) });
/** Past the quiet time between two notices. */
beforeEach(() => mock.timers.tick(3_600_000));

async function pairWhile(state: { focused?: boolean; permission?: boolean; name?: string }) {
  sent.length = 0;
  focused = state.focused ?? false;
  permission = state.permission ?? true;
  const pairing = hostPairing();
  const view = await draw(<PlayOnHostPairDialog />);
  await act(() => pairing.begin(1, { ...PEER, name: state.name ?? PEER.name }));
  await settle();
  const code = pairing.current()!.code;
  assert.match(document.body.textContent!, new RegExp(code.slice(0, 4)));
  await act(() => pairing.cancel());
  await view.unmount();
  return code;
}

test("a pairing behind other windows is announced once, without its code", async () => {
  const code = await pairWhile({});
  assert.equal(sent.length, 1);
  assert.equal(sent[0].title, "Pair \u2068My phone\u2069 with this Harbor?");
  assert.equal(sent[0].body, "Android · Open Harbor to see the code.");
  assert.equal(JSON.stringify(sent).includes(code.slice(0, 4)), false);
});

test("nothing is sent when Harbor is in front or notifications are off", async () => {
  await pairWhile({ focused: true });
  assert.equal(sent.length, 0);
  await pairWhile({ permission: false });
  assert.equal(sent.length, 0);
});

test("a click on it brings Harbor to the front", async () => {
  const stop = await startDeepLinkBridge();
  const link = "harbor://show";
  events.get("harbor:notification-click")!({ payload: "harbor://unknown" });
  await settle();
  assert.equal(shown, 0);
  events.get("harbor:notification-click")!({ payload: link });
  await settle();
  assert.equal(shown, 1);
  stop();
});

test("a click after the code is gone says so, but not after a pairing that worked", async () => {
  const { ListToastHost } = await import("@/components/lists/list-toast");
  const { SHOWN_EVENT } = await import("@/lib/deep-link");
  const pairing = hostPairing();
  const view = await draw(
    <>
      <PlayOnHostPairDialog />
      <ListToastHost />
    </>,
  );
  const click = () => act(() => void window.dispatchEvent(new window.Event(SHOWN_EVENT)));
  const says = () => document.body.textContent!.includes("That code has expired");
  await act(() => pairing.begin(1, PEER));
  await click();
  assert.equal(says(), false, "the code is still open");
  const { code } = pairing.current()!;
  await act(async () => void (await pairing.submit(1, code, undefined).catch(() => {})));
  await click();
  assert.equal(says(), false, "it was used");
  await act(() => pairing.begin(1, PEER));
  await act(() => pairing.cancel());
  await click();
  assert.equal(says(), true);
  await view.unmount();
});

test("a device that begins again and again is announced once in ten minutes", async () => {
  const pairing = hostPairing();
  sent.length = 0;
  focused = false;
  permission = true;
  const view = await draw(<PlayOnHostPairDialog />);
  for (let i = 0; i < 60; i++) {
    await act(() => pairing.begin(1, { ...PEER, id: `phone-${i}` }));
    await settle();
    mock.timers.tick(20_000);
  }
  assert.equal(sent.length, 2, "twenty minutes");
  await act(() => pairing.cancel());
  await view.unmount();
});

test("the name of the other device cannot turn or push away the question", async () => {
  await pairWhile({ name: `\u202eevil\u200b\u0085${"x".repeat(100)}` });
  const { title } = sent[0];
  assert.equal(/[\u202e\u200b\u0085]/.test(title), false);
  assert.match(title, /^Pair \u2068evil x{35}…\u2069 with this Harbor\?$/);
});
