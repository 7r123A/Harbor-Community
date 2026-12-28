import assert from "node:assert/strict";
import test from "node:test";
import { gamepadHook } from "./helpers/gamepad-hook.ts";

test("a gamepad leads through the pages unless a film has Harbor's window", async () => {
  const pad = await gamepadHook();
  for (const film of [null, { meta: {} }, { meta: {}, pipDocked: true }]) {
    pad.play(film);
    pad.press("east");
    pad.release("east");
  }
  const heard = pad.heard();
  pad.close();
  assert.deepEqual(heard, ["page: back", "film: Escape", "page: back"]);
});
