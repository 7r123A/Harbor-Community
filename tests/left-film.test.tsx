import { act, renderElement } from "./helpers/picker-dom.tsx";
import { settle } from "./helpers/window-keys.tsx";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { RemoteLeftFilm } from "../src/lib/remote/protocol.ts";
import type { PlayerSrc } from "../src/lib/view.tsx";

const { idleSnapshot } = await import("../src/lib/remote/protocol.ts");
const { sendPhonePlayback } = await import("../src/lib/remote/phone-playback.ts");
const { buildRemoteSnapshotInner, registerRemotePlayback, rememberLeftFilm } =
  await import("../src/lib/remote/session.ts");
const { default: PairedRemote } = await import("../src/views/mobile/paired-remote.tsx");

let clock = 1;
const left = (more: Partial<RemoteLeftFilm> = {}): RemoteLeftFilm => ({
  metaId: "tt1",
  metaType: "series",
  name: "A series",
  season: 2,
  episode: 30,
  // An anime, whose title page counts the episodes of each season.
  shown: { season: 3, episode: 5 },
  positionMs: 2_530_000,
  leftAt: (clock += 1),
  ...more,
});

/** The remote on a phone, for a Harbor where `film` was left. */
async function remote(t: TestContext, film?: RemoteLeftFilm) {
  const asked: object[] = [];
  const listen = (event: Event) => asked.push((event as CustomEvent).detail);
  window.addEventListener("harbor:remote-open", listen);
  let closed = 0;
  let shown = idleSnapshot({ left: film });
  const link = {
    id: "tv",
    name: "Living room",
    request: async (_: string, body: unknown) => (body === null ? shown : true),
  };
  const open = () =>
    renderElement(<PairedRemote link={link as never} close={() => (closed += 1)} />);
  let page = await open();
  t.after(async () => {
    window.removeEventListener("harbor:remote-open", listen);
    await page.unmount();
  });
  await settle(500);
  const button = (name: string) =>
    [...document.querySelectorAll("button")].find((b) => (b.ariaLabel ?? b.textContent) === name);
  return {
    asked,
    button,
    closed: () => closed,
    text: () => document.body.textContent ?? "",
    tap: async (name: string) => {
      await act(() => button(name)!.click());
      await settle();
    },
    shows: async (next?: RemoteLeftFilm) => {
      shown = idleSnapshot({ left: next });
      await settle(500);
      await settle(500);
    },
    isOpenedAgain: async () => {
      await page.unmount();
      page = await open();
      await settle(500);
    },
  };
}

test("Play here goes on on the phone, which is no remote any more", async (t) => {
  const film = left();
  const phone = await remote(t, film);
  assert.match(phone.text(), /A series.*S3 E5 · 42:10/);
  const title = { id: "tt1", type: "series", name: "A series" } as const;
  assert.equal(sendPhonePlayback(title), true);
  await phone.tap("Play here");
  assert.deepEqual(phone.asked, [{ ...film, action: "playMeta" }]);
  assert.equal(phone.closed(), 1);
  // What the phone plays from now on stays on the phone.
  assert.equal(sendPhonePlayback(title), false);
});

test("what was put away stays away, and the next film is offered again", async (t) => {
  const film = left();
  const phone = await remote(t, film);
  await phone.tap("Dismiss");
  assert.equal(phone.button("Play here"), undefined);
  await phone.isOpenedAgain();
  assert.equal(phone.button("Play here"), undefined);
  await phone.shows(left({ metaId: "tt2", name: "Another" }));
  assert.match(phone.text(), /Another/);
  assert.deepEqual([phone.asked, phone.closed()], [[], 0]);
});

test("there is no offer from an older Harbor, or once something plays", async (t) => {
  const phone = await remote(t);
  assert.equal(phone.button("Play here"), undefined);
  await phone.shows(left());
  assert.ok(phone.button("Play here"));
  await phone.shows();
  assert.equal(phone.button("Play here"), undefined);
});

test("a link instead of a title is not opened", async (t) => {
  const phone = await remote(t, left({ metaId: "url:https://a.example/film.mp4" }));
  await phone.tap("Play here");
  assert.deepEqual([phone.asked, phone.closed()], [[], 0]);
});

test("a link, a file or a channel of the phone is not sent to the other device", async (t) => {
  await remote(t);
  for (const id of [
    "url:https://a.example/key",
    "page-stream:https://a.example",
    "torbox:1",
    "vod:1",
  ])
    assert.equal(sendPhonePlayback({ id, type: "movie", name: "Mine" }), false, id);
});

// The computer, which makes the offer.
const offered = () => buildRemoteSnapshotInner().left;
const src = (id: string, more: object = {}) =>
  ({ url: "film", title: "A film", meta: { id, type: "movie", name: "A film" }, ...more }) as never;
const plays = (film: PlayerSrc) =>
  registerRemotePlayback({ src: film, snap: { subtitleTracks: [] }, castDevice: null } as never);
const leaves = (film: PlayerSrc) => {
  plays(film);
  rememberLeftFilm(film, undefined, 60);
  // The player still says something while it closes.
  plays(film);
  registerRemotePlayback(null);
};

test("the offer is for the last film, for this person and for half an hour", async () => {
  const person = (activeId: string) => {
    const profiles = ["one", "two"].map((id) => ({ id, name: id, isPrimary: id === "one" }));
    localStorage.setItem("harbor.profiles.v1", JSON.stringify({ activeId, profiles }));
  };
  person("one");
  leaves(src("tt1"));
  assert.equal(offered()?.metaId, "tt1");
  person("two");
  assert.equal(offered(), undefined);
  person("one");
  await settle(29 * 60_000);
  assert.equal(offered()?.metaId, "tt1");
  await settle(2 * 60_000);
  assert.equal(offered(), undefined);

  leaves(src("tt1"));
  plays(src("tt2"));
  registerRemotePlayback(null);
  assert.equal(offered(), undefined);
});

test("files, links and channels of the computer are not offered", () => {
  for (const id of ["local:a", "url:https://a.example/key", "torbox:1", "vod:1", "iptv:1"]) {
    leaves(src(id));
    assert.equal(offered(), undefined, id);
  }
});
