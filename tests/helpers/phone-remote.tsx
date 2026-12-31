import { act, renderElement } from "./picker-dom.tsx";
import { settle } from "./window-keys.tsx";
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import type { RemoteCommand, RemoteSnapshot } from "../../src/lib/remote/protocol.ts";
import type { MobileRemoteStyle } from "../../src/views/mobile/remote-style.ts";

const { closeTopBackLayer } = await import("../../src/lib/back-layer.ts");
const { idleSnapshot } = await import("../../src/lib/remote/protocol.ts");
const { setMobileRemoteStyle } = await import("../../src/views/mobile/remote-style.ts");
const { default: PairedRemote } = await import("../../src/views/mobile/paired-remote.tsx");
// The remote loads it when somebody wants it.
await import("../../src/views/remote-app.tsx");

// jsdom does not know the classes, and Back asks what lies over the page.
document.head.insertAdjacentHTML("beforeend", "<style>.fixed { position: fixed }</style>");

const FILM = { idle: false, mediaId: "tt1", mediaTitle: "A film", durationSec: 6_000 };

/** The remote on a phone, for a Harbor that plays a film. */
export async function phoneRemote(
  t: TestContext,
  host: Partial<RemoteSnapshot> = {},
  style: MobileRemoteStyle = "dpad",
) {
  let shown = idleSnapshot({ ...FILM, ...host });
  let isThere = true;
  const sent: RemoteCommand[] = [];
  const link = {
    id: "tv",
    name: "Living room",
    request: async (_: string, command: RemoteCommand | "release" | null) => {
      if (!isThere) throw new Error("away");
      if (command === null) return shown;
      if (command !== "release" && command.action !== "castDiscover") sent.push(command);
      return true;
    },
  } as unknown as Parameters<typeof PairedRemote>[0]["link"];
  const page = await renderElement(<PairedRemote link={link} close={() => {}} />);
  await act(() => setMobileRemoteStyle(style));
  t.after(page.unmount);
  await settle(500);
  const button = (name: string) =>
    [...document.querySelectorAll("button")].findLast(
      (b) => b.getAttribute("aria-label") === name || b.textContent === name,
    );
  return {
    /** What the phone has asked for, without the search for devices. */
    sent,
    button,
    tap: async (name: string) => {
      const found = button(name);
      assert.ok(found, `there is no "${name}"`);
      await act(() => found.click());
      await settle();
    },
    /** What the other Harbor says from now on. */
    shows: async (next: Partial<RemoteSnapshot>) => {
      shown = idleSnapshot({ ...FILM, ...host, ...next });
      await settle(500);
      await settle(500);
    },
    goes: async (there: boolean) => {
      isThere = there;
      await settle(500);
      await settle(500);
    },
    /** The Back key of the phone, which closes what is on top. */
    pressesBack: async () => {
      await act(() =>
        assert.equal(
          closeTopBackLayer(() => assert.fail("left the page")),
          true,
        ),
      );
      await settle(500);
    },
    isOpen: () => document.querySelector('[role="dialog"][aria-label="Remote"]') !== null,
  };
}
