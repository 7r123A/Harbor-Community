import { wholeHarbor } from "./helpers/whole-harbor.tsx";
import { settle } from "./helpers/window-keys.tsx";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

const LINKED = "tt0111161";

const FILE = { name: "One", title: "A.Series.S01E01.mp4", url: "https://films.example/1.mp4" };

/** The list has a file and an entry of an add-on that is a link to another title. */
async function picksLinkedTitle(t: TestContext, isChild: boolean) {
  const harbor = await wholeHarbor(t, {}, { instantPlay: false }, { isChild });
  const before = globalThis.fetch;
  let opened = false;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const address = String(input);
    if (address.includes(`/meta/movie/${LINKED}`)) opened = true;
    if (!address.includes("/stream/")) return before(input, init);
    const externalUrl = `stremio:///detail/movie/${LINKED}`;
    return Response.json({ streams: [FILE, { name: "Watch this instead", externalUrl }] });
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = before;
  });
  await harbor.wants(1);
  await settle(1_000);
  await harbor.click("Show everything anyway");
  await settle(1_000);
  await harbor.click("View details");
  await settle(1_000);
  return { opened, refused: harbor.text().includes("Ask a grown-up to switch profiles.") };
}

test("a link to a title in the source list opens it for a grown-up", async (t) => {
  assert.deepEqual(await picksLinkedTitle(t, false), { opened: true, refused: false });
});

test("in a child's profile the same link opens nothing and says why", async (t) => {
  assert.deepEqual(await picksLinkedTitle(t, true), { opened: false, refused: true });
});
