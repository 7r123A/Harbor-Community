import { phoneRemote } from "./helpers/phone-remote.tsx";
import { settle } from "./helpers/window-keys.tsx";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { RemoteSnapshot } from "../src/lib/remote/protocol.ts";
import type { MobileRemoteStyle } from "../src/views/mobile/remote-style.ts";

const ANSWERS = { backCloses: "player", canLeave: true } as const;
const isAsking = () => /Leave what you're watching/.test(document.body.textContent ?? "");

async function controls(
  t: TestContext,
  host: Partial<RemoteSnapshot>,
  style: MobileRemoteStyle = "dpad",
) {
  const phone = await phoneRemote(t, host, style);
  const asksToLeave = async () => {
    await phone.tap(style === "dpad" ? "Back" : "Back on display");
    assert.equal(isAsking(), true);
  };
  return { ...phone, asksToLeave };
}

for (const style of ["dpad", "minimal"] as const) {
  test(`Leave ends the film instead of pressing Back: ${style}`, async (t) => {
    const phone = await controls(t, ANSWERS, style);
    await phone.asksToLeave();
    assert.deepEqual(phone.sent, []);
    await phone.tap("Leave");
    assert.deepEqual(phone.sent, [{ action: "leavePlayer", home: false }]);
    assert.equal(isAsking(), false);
  });

  // Android's Back closed the whole remote, because the question was no window to it.
  test(`Back of the phone closes the question and not the remote: ${style}`, async (t) => {
    const phone = await controls(t, ANSWERS, style);
    await phone.asksToLeave();
    await phone.pressesBack();
    assert.deepEqual([isAsking(), phone.isOpen(), phone.sent], [false, true, []]);
  });

  // "Leave" would have closed a page of the computer.
  test(`the question goes when the film ends: ${style}`, async (t) => {
    const phone = await controls(t, ANSWERS, style);
    await phone.asksToLeave();
    await phone.shows({ idle: true, mediaId: null });
    assert.equal(isAsking(), false);
  });

  test(`the question waits while the computer is away: ${style}`, async (t) => {
    const phone = await controls(t, ANSWERS, style);
    await phone.asksToLeave();
    await phone.goes(false);
    assert.equal(phone.button("Leave"), undefined);
    assert.equal(phone.button("Connecting...")?.disabled, true);
    await phone.goes(true);
    await phone.tap("Leave");
    assert.deepEqual(phone.sent, [{ action: "leavePlayer", home: false }]);
  });
}

test("Home ends the film first, and goes home at once when nothing plays", async (t) => {
  const phone = await controls(t, ANSWERS);
  await phone.tap("Home");
  await phone.tap("Leave");
  assert.deepEqual(phone.sent.splice(0), [{ action: "leavePlayer", home: true }]);
  await phone.shows({ idle: true, mediaId: null });
  await phone.tap("Home");
  assert.deepEqual(phone.sent, [{ action: "goView", view: "home" }]);
});

test("Back is sent without a question when it does not end the film", async (t) => {
  const phone = await controls(t, { ...ANSWERS, backCloses: "window" });
  await phone.tap("Back");
  assert.equal(isAsking(), false);
  assert.deepEqual(phone.sent, [{ action: "nav", key: "back" }]);
});

const BACK = { action: "nav", key: "back" };
const HOME = { action: "goView", view: "home" };

test("an older Harbor that stays in the film after Back is sent home", async (t) => {
  const phone = await controls(t, {});
  await phone.asksToLeave();
  await phone.tap("Leave");
  assert.deepEqual(phone.sent, [BACK]);
  await settle(3_000);
  assert.deepEqual(phone.sent, [BACK, HOME]);
  await settle(5_000);
  assert.equal(phone.sent.length, 2);
});

test("an older Harbor that left the film, or plays the next one, is not sent home", async (t) => {
  for (const next of [{ idle: true, mediaId: null }, { mediaId: "tt2" }]) {
    const phone = await controls(t, {});
    await phone.asksToLeave();
    await phone.tap("Leave");
    await phone.shows(next);
    await settle(3_000);
    assert.deepEqual(phone.sent, [BACK]);
  }
});

test("whoever wants to go on watching after all is not sent home either", async (t) => {
  const phone = await controls(t, {});
  await phone.asksToLeave();
  await phone.tap("Leave");
  await phone.asksToLeave();
  await phone.tap("Keep watching");
  await settle(3_000);
  assert.deepEqual(phone.sent, [BACK]);
});
