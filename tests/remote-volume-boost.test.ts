import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule } from "./helpers/module-dom.ts";
import { hookHarness } from "./helpers/hook-harness.ts";
import { type useVolumeSteps, volumeStep } from "../src/lib/remote/volume-step.ts";

const nothing = new Proxy({}, { get: (_, key) => (key === "__esModule" ? true : () => null) });

const saved: object[] = [];
const volumes = { writePlayerVolume: (prefs: object) => saved.push(prefs) };

/** What the player is set to when the remote asks for `volume`. */
async function ask(volume: number, maxVolume?: number, casting = false) {
  const set: number[] = [];
  saved.length = 0;
  const session = evaluateModule(
    "src/lib/remote/session.ts",
    new Proxy(
      {},
      { has: () => true, get: (_, name) => (name === "@/lib/player-volume" ? volumes : nothing) },
    ),
  );
  session.registerRemotePlayback({
    bridge: { setVolume: (v: number) => set.push(v), setMuted: () => {} },
    snap: { status: "playing", volume: 1.2, muted: false },
    src: { meta: { id: "tt1" } },
    castDevice: casting ? { id: "tv" } : null,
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

test("a volume from the remote is kept for the next title", async () => {
  await ask(0.2);
  assert.deepEqual(saved, [{ volume: 0.2, muted: false }]);
});

test("the remote does not turn the silent player while casting", async () => {
  assert.deepEqual(await ask(0.2, 2, true), []);
  assert.deepEqual(saved, []);
});

type Heard = Parameters<typeof volumeStep>[0];

function near(heard: Heard, step: number, volume: number) {
  const command = volumeStep(heard, step);
  assert.ok(command?.action === "setVolume", "asks for a volume");
  assert.ok(Math.abs(command.volume - volume) < 1e-9, `${command.volume} is not ${volume}`);
}

test("volume up on the remote never turns a boosted volume down", () => {
  near({ volume: 1.2, muted: false, maxVolume: 2 }, 0.1, 1.3);
  near({ volume: 1.95, muted: false, maxVolume: 2 }, 0.1, 2);
  assert.equal(volumeStep({ volume: 2, muted: false, maxVolume: 2 }, 0.1), null);
  // A host of an older version stops at 1 itself.
  assert.equal(volumeStep({ volume: 1.2, muted: false }, 0.1), null);
  const unmute = { action: "setMuted", muted: false };
  assert.deepEqual(volumeStep({ volume: 1.5, muted: true }, 0.1), unmute);
});

test("other steps of the remote stay as they were", () => {
  near({ volume: 0.5, muted: false }, 0.1, 0.6);
  near({ volume: 0.95, muted: false }, 0.1, 1);
  near({ volume: 0.05, muted: false }, -0.1, 0);
  near({ volume: 1.2, muted: false, maxVolume: 2 }, -0.1, 1.1);
  near({ volume: 1.5, muted: true, maxVolume: 2 }, 0.1, 1.6);
});

test("quick presses add up before the computer has answered", (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const sent: number[] = [];
  const { renderHook } = hook();
  const press = renderHook({ volume: 1, muted: false, maxVolume: 2 }, (command) => {
    if (command.action === "setVolume") sent.push(Math.round(command.volume * 10) / 10);
  });
  press(0.1);
  press(0.1);
  press(0.1);
  t.mock.timers.tick(5000);
  press(0.1);
  assert.deepEqual(sent, [1.1, 1.2, 1.3, 1.1]);
});

function hook() {
  const harness = hookHarness("src/lib/remote/volume-step.ts", "useVolumeSteps", {});
  return { renderHook: (...args: Parameters<typeof useVolumeSteps>) => harness.render(...args) };
}
