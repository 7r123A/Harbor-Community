import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import * as React from "react";
import { act, renderElement } from "./helpers/picker-dom.tsx";

const { PairDevice } = await import("@/components/device-center");
const { useDeviceCards } = await import("@/lib/devices/device-cards");
const { useSettings } = await import("@/lib/settings");
const { rememberPairing } = await import("@/lib/lan-trust");
const { PAIR_HOST_TTL_MS } = await import("@/lib/lan-pair-host");

const OWN = "192.168.1.20";
let reachable = (_host: string) => true;
let hostClock = 0;

/** The other end of every connection: answers a pairing like Harbor does, or stays silent. */
class FakeSocket {
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  constructor(url: string) {
    if (reachable(new URL(url).hostname)) queueMicrotask(() => this.onopen?.());
  }
  send(text: string) {
    const frame = JSON.parse(text);
    const reply =
      frame.t === "hello"
        ? { t: "hello", proto: 99, trust: "1", id: "other" }
        : {
            t: "ack",
            id: frame.id,
            ok: frame.step === "begin",
            ...(frame.step === "begin"
              ? { expiresAt: hostClock + PAIR_HOST_TTL_MS, len: 6, streamingOnly: frame.streamingOnly }
              : { code: "badCode" }),
          };
    queueMicrotask(() => this.onmessage?.({ data: JSON.stringify(reply) }));
  }
  close() {}
}
Object.assign(globalThis, { WebSocket: FakeSocket });
// The page has its own timers, which the mocked ones do not replace.
Object.assign(window, {
  setTimeout: (run: () => void, ms?: number) => globalThis.setTimeout(run, ms),
  clearTimeout: (id?: number) => globalThis.clearTimeout(id),
  setInterval: (run: () => void, ms?: number) => globalThis.setInterval(run, ms),
  clearInterval: (id?: number) => globalThis.clearInterval(id),
});

function insideHarbor() {
  Object.assign(globalThis, { isTauri: true });
  Object.assign(window, {
    __TAURI_INTERNALS__: {
      transformCallback: () => 1,
      unregisterCallback() {},
      invoke: async (command: string) => (command === "lan_ip" ? OWN : null),
    },
  });
}

let show: () => void;
/** Draws its content later: Harbor's settings do desktop work when they start inside the app. */
function Later({ children }: { children: React.ReactNode }) {
  const [on, setOn] = React.useState(false);
  show = () => setOn(true);
  return on ? children : null;
}

const settle = async (rounds = 20) => {
  for (let i = 0; i < rounds; i++) await act(() => new Promise((done) => setImmediate(done)));
};

/** Making the pairing keys takes real time, which the mocked timers do not count. */
const until = async (ready: () => unknown) => {
  for (let i = 0; i < 2000 && !ready(); i++) await settle(1);
};

async function cards(t: TestContext, connections: boolean) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  let seen: ReturnType<typeof useDeviceCards> = [];
  let turn: (on: boolean) => void = () => {};
  function Cards() {
    const { update } = useSettings();
    turn = (remoteControlEnabled) => update({ remoteControlEnabled });
    seen = useDeviceCards();
    return null;
  }
  const view = await renderElement(
    <Later>
      <Cards />
    </Later>,
  );
  insideHarbor();
  await act(() => show());
  await act(() => turn(connections));
  for (let i = 0; i < 8; i++) {
    await settle();
    await act(() => t.mock.timers.tick(1000));
  }
  await settle();
  await view.unmount();
  Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  Reflect.deleteProperty(globalThis, "isTauri");
  return seen;
}

test("this device shows the address to type on the other one", async (t) => {
  reachable = () => true;
  const [own] = await cards(t, true);
  assert.equal(own.address, OWN);
  assert.equal(own.hint, undefined);
});

test("no address while nothing can connect here", async (t) => {
  reachable = () => true;
  const [own] = await cards(t, false);
  assert.equal(own.address, undefined);
  assert.equal(own.hint, undefined);
});

test("a firewall is named when Harbor answers here but not on its own address", async (t) => {
  reachable = (host) => host === "127.0.0.1";
  assert.equal((await cards(t, true))[0].hint, "devices.selfBlocked");
});

test("a Harbor that does not answer at all is not blamed on a firewall", async (t) => {
  reachable = () => false;
  assert.equal((await cards(t, true))[0].hint, undefined);
});

test("an offline device says what to check", async (t) => {
  reachable = () => true;
  rememberPairing({
    peerId: "pc",
    token: "a".repeat(64),
    name: "PC",
    platform: "windows",
    version: "1.1.0",
    host: "192.168.1.30",
    pairedAt: 1,
  });
  const pc = (await cards(t, true)).find((card) => card.id === "pc");
  // Not chosen to connect to yet: its card offers Connect instead.
  assert.equal(pc?.canConnect, true);
  assert.equal(pc?.hint, undefined);
  const { configureDevices } = await import("@/lib/devices/network");
  configureDevices({ peers: ["pc"] });
  t.mock.timers.reset();
  const chosen = (await cards(t, true)).find((card) => card.id === "pc");
  assert.equal(chosen?.connected, false);
  assert.equal(chosen?.hint, "devices.offlineHint");
});

test("the code field counts down and closes when the code is over, whatever the other clock says", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: 1_000_000_000_000 });
  reachable = () => true;
  hostClock = Date.now() - 60 * 60 * 1000;
  const view = await renderElement(<PairDevice external />);
  const field = () => document.querySelector<HTMLInputElement>("input");
  const submit = () => document.querySelector("form")!.requestSubmit();
  const type = async (text: string) => {
    const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    await act(() => {
      set.call(field(), text);
      field()!.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  };
  const timer = () => document.querySelector('[role="timer"]')?.textContent;
  try {
    await type("192.168.1.30");
    await act(() => submit());
    await until(timer);
    assert.match(timer() ?? "", /2:00/);
    await act(() => t.mock.timers.tick(30_000));
    assert.match(timer() ?? "", /1:30/);

    await type("WRONG1");
    await act(() => submit());
    await until(() => document.querySelector('[role="alert"]'));
    assert.match(timer() ?? "", /1:30/, "a wrong code does not start the time again");

    await act(() => t.mock.timers.tick(PAIR_HOST_TTL_MS));
    await settle();
    assert.equal(timer(), undefined);
    assert.ok(document.querySelector('[role="alert"]'));
    assert.equal(field()?.autocomplete, "off", "back at the address, not at a dead code field");
  } finally {
    await view.unmount();
  }
});
