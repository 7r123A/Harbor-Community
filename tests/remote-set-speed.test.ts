import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule } from "./helpers/module-dom.ts";
import * as steps from "../src/lib/seek-step.ts";

const nothing = new Proxy({}, { get: (_, key) => (key === "__esModule" ? true : () => null) });

test("a speed from the phone is used and saved only when the player allows it", async () => {
  const played: number[] = [];
  const saved: unknown[] = [];
  const shown: number[] = [];
  const mocks: Record<string, unknown> = {
    "@/lib/seek-step": steps,
    "@/lib/player-prefs": {
      writePlayerPrefs: (id: string, patch: object) => saved.push([id, patch]),
    },
  };
  const session = evaluateModule(
    "src/lib/remote/session.ts",
    new Proxy(mocks, {
      has: () => true,
      get: (known, name: string) => known[name] ?? nothing,
    }),
  );
  session.registerRemotePlayback({
    bridge: { setRate: (rate: number) => played.push(rate) },
    snap: { status: "playing" },
    src: { meta: { id: "tt1" } },
    onSpeedFeedback: (rate: number) => shown.push(rate),
  });
  const send = (speed: unknown) => session.dispatchRemoteCommand({ action: "setSpeed", speed });

  for (const bad of [0, -5, 0.05, 4.01, 999, NaN, Infinity, "1.5", null, undefined]) {
    await send(bad);
  }
  assert.deepEqual(played, []);
  assert.deepEqual(saved, []);
  assert.deepEqual(shown, []);

  // 0.1 is the slowest custom speed, 4 the fastest.
  for (const good of [0.1, 1.5, 4]) await send(good);
  assert.deepEqual(played, [0.1, 1.5, 4]);
  assert.deepEqual(shown, played, "the player shows the new speed");
  assert.deepEqual(saved, [
    ["tt1", { rate: 0.1 }],
    ["tt1", { rate: 1.5 }],
    ["tt1", { rate: 4 }],
  ]);
});
