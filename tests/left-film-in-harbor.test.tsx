import { emit } from "@tauri-apps/api/event";
import { act } from "./helpers/picker-dom.tsx";
import { wholeHarbor } from "./helpers/whole-harbor.tsx";
import { settle } from "./helpers/window-keys.tsx";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

const { buildRemoteSnapshotInner } = await import("@/lib/remote/session");
const { playHere } = await import("@/lib/remote/phone-playback");

const left = () => buildRemoteSnapshotInner().left;

const isAt = async (positionSec: number) => {
  const now = { event: "property-change", name: "time-pos", data: positionSec };
  await act(() => emit("mpv://event", now));
  await settle(1_000);
};

/** Harbor plays the first episode, and somebody leaves it at `positionSec` of 3000. */
async function leavesAt(t: TestContext, positionSec: number) {
  const starts: unknown[] = [];
  const harbor = await wholeHarbor(
    t,
    {
      mpv_probe: () => ({ available: true }),
      mpv_start: (asked) => void starts.push((asked as any).args.startAtSec),
      mpv_command: (asked) => {
        const { cmd } = asked as { cmd: unknown[] };
        if (cmd[0] === "loadfile") starts.push(Number(String(cmd[4]).replace("start=", "")));
      },
    },
    { playerConfirmLeave: false },
  );
  await harbor.wants(1);
  await harbor.finds();
  await harbor.runs();
  await isAt(positionSec);
  assert.equal(left(), undefined);
  await harbor.press("Escape");
  await settle(1_000);
  assert.equal(harbor.hasFilm(), false);
  return { harbor, starts };
}

test("what one leaves on the computer goes on from there on another device", async (t) => {
  const { harbor, starts } = await leavesAt(t, 900);
  const film = left()!;
  assert.equal(JSON.stringify(film).includes("films.example"), false);
  const { metaId, metaType, name, season, episode, positionMs, shown } = film;
  assert.deepEqual(
    { metaId, metaType, name, season, episode, positionMs, shown: [shown?.season, shown?.episode] },
    {
      metaId: "tt0903747",
      metaType: "series",
      name: "A series",
      season: 1,
      episode: 1,
      positionMs: 900_000,
      shown: [1, 1],
    },
  );
  // This Harbor is the other device now. It has a place of its own, but that is not what was asked.
  starts.length = 0;
  await act(() => playHere({ ...film, positionMs: 1_234_000 }));
  await settle(1_000);
  await harbor.finds();
  await harbor.runs();
  assert.equal(harbor.hasFilm(), true);
  assert.deepEqual(starts, [1234]);
  // Harbor waits minutes for a film that does not get there.
  await isAt(1_234);
  // Something plays again, so there is nothing left to offer.
  assert.equal(left(), undefined);
});

test("an episode that was seen to its end is not offered", async (t) => {
  await leavesAt(t, 2_950);
  assert.equal(left(), undefined);
});
