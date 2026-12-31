import { desktopWindows } from "./helpers/desktop-windows.ts";
import { act } from "./helpers/picker-dom.tsx";
import { wholeHarbor } from "./helpers/whole-harbor.tsx";
import { settle } from "./helpers/window-keys.tsx";
import "./_indexeddb-stub.ts";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { RemoteCommand } from "../src/lib/remote/protocol.ts";
import type { Settings } from "../src/lib/settings/types.ts";

// The sounds of Big Picture. Whatever is asked of them, there is nothing to hear.
const silent: object = new Proxy(function () {}, {
  get: (_, name) => (name === Symbol.toPrimitive ? () => 0 : silent),
  apply: () => silent,
  set: () => true,
});
Object.assign(window, {
  AudioContext: function () {
    return silent;
  },
});

const { asksBeforeBack } = await import("@/lib/remote/protocol");
const { buildRemoteSnapshot, dispatchRemoteCommand } = await import("@/lib/remote/session");
const { enterBigPicture, exitBigPicture } = await import("@/lib/big-picture");
const { setPlayerInteractionLocked } = await import("@/lib/player/interaction-lock");
const { closeLeaveConfirm, getLeaveConfirm } = await import("@/lib/player/leave-confirm");

async function plays(
  t: TestContext,
  settings: Partial<Settings> = {},
  { onTelevision = false } = {},
) {
  const desktop = {
    ...desktopWindows("1600x1000", "480x320", "1920x1080").does,
    mpv_probe: () => ({ available: true }),
  };
  const harbor = await wholeHarbor(t, desktop, settings);
  t.after(closeLeaveConfirm);
  t.after(exitBigPicture);
  if (onTelevision) {
    await act(() => enterBigPicture());
    await settle(500);
  }
  await harbor.wants(1);
  await harbor.finds();
  if (onTelevision) {
    await settle(1_500);
    if (harbor.isLooking()) await harbor.finds();
  }
  await harbor.runs();
  assert.equal(harbor.hasFilm(), true);
  return harbor;
}

const phone = async (command: RemoteCommand) => {
  await act(() => void dispatchRemoteCommand(command));
  await settle(1_500);
};
const LEAVE = { action: "leavePlayer" } as const;
const BACK = { action: "nav", key: "back" } as const;
const asks = () => asksBeforeBack(buildRemoteSnapshot());

test("Leave on the phone ends the film on a television at once, whatever its controls do", async (t) => {
  const harbor = await plays(t, {}, { onTelevision: true });
  assert.deepEqual([asks(), buildRemoteSnapshot().canLeave], [true, true]);
  await phone(LEAVE);
  assert.deepEqual([harbor.hasFilm(), getLeaveConfirm().open], [false, false]);
});

// It used to open the question of the television and to close it again, without an end.
test("Back from an older phone leaves the film on a television without a second question", async (t) => {
  const harbor = await plays(t, {}, { onTelevision: true });
  for (let press = 0; press < 4 && harbor.hasFilm(); press += 1) {
    await phone(BACK);
    assert.equal(getLeaveConfirm().open, false);
  }
  assert.equal(harbor.hasFilm(), false);
});

test("the television still asks when its own remote leaves the film, and the phone can close that", async (t) => {
  const harbor = await plays(t, {}, { onTelevision: true });
  for (let press = 0; press < 4 && !getLeaveConfirm().open; press += 1)
    await harbor.press("Escape");
  assert.equal(getLeaveConfirm().open, true);
  assert.equal(asks(), false);
  await phone(BACK);
  assert.deepEqual([harbor.hasFilm(), getLeaveConfirm().open], [true, false]);
  assert.equal(asks(), true);
});

test("Leave answers the question that is open on the computer too", async (t) => {
  const harbor = await plays(t);
  await harbor.press("Escape");
  assert.equal(getLeaveConfirm().open, true);
  await phone(LEAVE);
  assert.deepEqual([harbor.hasFilm(), getLeaveConfirm().open], [false, false]);
});

test("Leave works in a locked player, as Home and the phone's other buttons do", async (t) => {
  const harbor = await plays(t);
  t.after(() => setPlayerInteractionLocked(false));
  setPlayerInteractionLocked(true);
  await phone(BACK);
  assert.equal(harbor.hasFilm(), true);
  await phone(LEAVE);
  assert.equal(harbor.hasFilm(), false);
});

test("a film in its own window ends with Leave, and Back goes back a page without a question", async (t) => {
  const harbor = await plays(t, { pipBehavior: "native" });
  assert.equal(asks(), true);
  await harbor.press("u");
  await harbor.opensTitle();
  assert.deepEqual([harbor.hasFilm(), harbor.showsFilm()], [true, false]);
  assert.equal(asks(), false);
  await phone({ ...LEAVE, home: true });
  assert.equal(harbor.hasFilm(), false);
  assert.doesNotMatch(harbor.text(), /Episode 2/);
});

test("Leave between two episodes calls off the next one", async (t) => {
  const harbor = await plays(t);
  await harbor.ends();
  assert.deepEqual([harbor.hasFilm(), harbor.isLooking()], [false, true]);
  await phone(LEAVE);
  await harbor.finds();
  assert.equal(harbor.hasFilm(), false);
});
