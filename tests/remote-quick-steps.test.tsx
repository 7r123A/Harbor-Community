import { phoneRemote } from "./helpers/phone-remote.tsx";
import { settle } from "./helpers/window-keys.tsx";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { TrackInfo } from "../src/lib/player/bridge.ts";

const { dispatchRemoteCommand, registerRemotePlayback } = await import("@/lib/remote/session");

const seeks = (phone: { sent: object[] }) =>
  phone.sent.splice(0).map((command) => ("positionSec" in command ? command.positionSec : command));

for (const [style, forward, back] of [
  ["dpad", "Forward", "Rewind"],
  ["minimal", "Seek forward 10 seconds", "Seek back 10 seconds"],
] as const) {
  test(`quick presses of forward and rewind add up: ${style}`, async (t) => {
    const phone = await phoneRemote(t, { positionSec: 100 }, style);
    for (const press of [forward, forward, forward, back]) await phone.tap(press);
    assert.deepEqual(seeks(phone), [110, 120, 130, 120]);
    // Somebody moved on at the computer meanwhile, so that is where the next press starts.
    await phone.shows({ positionSec: 400 });
    await settle(500);
    await phone.tap(forward);
    assert.deepEqual(seeks(phone), [410]);
  });

  test(`forward stops at the end and rewind at the beginning: ${style}`, async (t) => {
    const phone = await phoneRemote(t, { positionSec: 5_995 }, style);
    await phone.tap(forward);
    await phone.tap(forward);
    assert.deepEqual(seeks(phone), [6_000, 6_000]);
    await phone.shows({ positionSec: 4 });
    await settle(500);
    await phone.tap(back);
    assert.deepEqual(seeks(phone), [0]);
  });
}

test("a press for the next episode does not go on from the last one", async (t) => {
  const phone = await phoneRemote(t, { positionSec: 900, episode: { season: 1, episode: 1 } });
  await phone.tap("Forward");
  await phone.shows({ positionSec: 2, episode: { season: 1, episode: 2 } });
  await phone.tap("Forward");
  assert.deepEqual(seeks(phone), [910, 12]);
});

const track = (id: string, lang: string) => ({ id, lang, title: lang, selected: false });

/** A player with three subtitles, of which `reads` is the language of the person. */
function plays(t: TestContext, url: string, reads?: string) {
  let on: string | null = null;
  const picked: (string | null)[] = [];
  const show = (id: string | null) => {
    on = id;
    const tracks = [track("1", "bg"), track("2", "ar"), track("3", "en")];
    registerRemotePlayback({
      bridge: { setSubtitleTrack: () => assert.fail("the player would not remember this") },
      snap: { subtitleTracks: tracks.map((one) => ({ ...one, selected: one.id === on })) },
      src: { url, meta: { id: "tt1" } },
      castDevice: null,
      onPickSubtitle: (next: string | null) => {
        picked.push(next);
        show(next);
      },
      wantedSubtitle: (all: TrackInfo[]) => all.find((one) => one.lang === reads) ?? null,
    } as never);
  };
  show(null);
  t.after(() => registerRemotePlayback(null));
  return { picked, show, press: () => dispatchRemoteCommand({ action: "toggleSubtitles" }) };
}

test("switching the subtitles off and on again brings the same ones back", async (t) => {
  const player = plays(t, "a", "ar");
  player.show("3");
  await player.press();
  await player.press();
  assert.deepEqual(player.picked, [null, "3"]);
});

test("the first press shows the language one reads, or the first there is", async (t) => {
  const arabic = plays(t, "b", "ar");
  await arabic.press();
  assert.deepEqual(arabic.picked, ["2"]);
  // Another film has other subtitles under the same number.
  const japanese = plays(t, "c", "ja");
  await japanese.press();
  assert.deepEqual(japanese.picked, ["1"]);
});

for (const [opens, name] of [
  ["Speed & sleep", "Speed & sleep"],
  ["Keyboard", "Typing on your computer"],
  ["Apps", "Services"],
  ["Living room", "Play on"],
] as const)
  test(`Back of the phone closes what the remote has opened, and not the remote: ${opens}`, async (t) => {
    const phone = await phoneRemote(t, { target: { kind: "local", label: "Living room" } });
    const isShown = () => document.querySelector(`[role="dialog"][aria-label="${name}"]`) !== null;
    await phone.tap(opens);
    assert.equal(isShown(), true);
    await phone.pressesBack();
    assert.deepEqual([isShown(), phone.isOpen()], [false, true]);
  });
