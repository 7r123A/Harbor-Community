import assert from "node:assert/strict";
import test from "node:test";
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

async function pairWhile(state: { focused?: boolean; permission?: boolean }) {
  sent.length = 0;
  focused = state.focused ?? false;
  permission = state.permission ?? true;
  const pairing = hostPairing();
  const view = await draw(<PlayOnHostPairDialog />);
  await act(() => pairing.begin(1, PEER));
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
  assert.equal(sent[0].title, "Pair My phone with this Harbor?");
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
