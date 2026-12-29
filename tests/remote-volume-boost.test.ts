import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule } from "./helpers/module-dom.ts";
import { steppedVolume } from "../src/lib/remote/volume-step.ts";

const nothing = new Proxy({}, { get: (_, key) => (key === "__esModule" ? true : () => null) });

/** What the player is set to when the remote asks for `volume`. */
async function ask(volume: number, maxVolume?: number) {
  const set: number[] = [];
  const session = evaluateModule(
    "src/lib/remote/session.ts",
    new Proxy({}, { has: () => true, get: () => nothing }),
  );
  session.registerRemotePlayback({
    bridge: { setVolume: (v: number) => set.push(v), setMuted: () => {} },
    snap: { status: "playing", volume: 1.2, muted: false },
    src: { meta: { id: "tt1" } },
    maxVolume,
  });
  await session.dispatchRemoteCommand({ action: "setVolume", volume });
  return set;
}

test("the player takes a boosted volume from the remote, up to its own limit", async () => {
  assert.deepEqual(await ask(1.3, 2), [1.3]);
  assert.deepEqual(await ask(2.4, 2), [2]);
  assert.deepEqual(await ask(1.3, 1), [1], "no boost for a child or the web engine");
  assert.deepEqual(await ask(1.3), [1]);
  assert.deepEqual(await ask(-1, 2), [0]);
});

const near = (a: number | null, b: number) =>
  assert.ok(a !== null && Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test("volume up on the remote never turns a boosted volume down", () => {
  near(steppedVolume({ volume: 1.2, muted: false, maxVolume: 2 }, 0.1), 1.3);
  near(steppedVolume({ volume: 1.95, muted: false, maxVolume: 2 }, 0.1), 2);
  assert.equal(steppedVolume({ volume: 2, muted: false, maxVolume: 2 }, 0.1), null);
  // A host of an older version stops at 1 itself.
  assert.equal(steppedVolume({ volume: 1.2, muted: false }, 0.1), null);
});

test("other steps of the remote stay as they were", () => {
  near(steppedVolume({ volume: 0.5, muted: false }, 0.1), 0.6);
  near(steppedVolume({ volume: 0.95, muted: false }, 0.1), 1);
  near(steppedVolume({ volume: 0.05, muted: false }, -0.1), 0);
  near(steppedVolume({ volume: 1.2, muted: false, maxVolume: 2 }, -0.1), 1.1);
  near(steppedVolume({ volume: 1, muted: true }, 0.1), 1);
});
