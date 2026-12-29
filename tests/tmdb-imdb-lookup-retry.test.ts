import "./_localstorage-stub.ts";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { registerHooks } from "node:module";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { noteTmdbAnswer } from "../src/lib/providers/tmdb/refused-key.ts";

const client = new URL("../src/lib/providers/tmdb/tmdb-client.ts", import.meta.url).href;
const hook = registerHooks({
  load(url: string, context: unknown, next: (url: string, context: unknown) => unknown) {
    return url === client
      ? {
          format: "module",
          shortCircuit: true,
          source: "export const get = (...args) => globalThis.fixtureTmdbGet(...args);",
        }
      : next(url, context);
  },
});

type Resolver = typeof import("../src/lib/providers/tmdb/tmdb-imdb-resolve.ts");
let copies = 0;
const load = (): Promise<Resolver> =>
  import(`../src/lib/providers/tmdb/tmdb-imdb-resolve.ts?copy=${++copies}`);
await load();
hook.deregister();

let online = () => {};
(globalThis as any).addEventListener = (type: string, listener: () => void) => {
  if (type === "online") online = listener;
};

const MINUTE = 60_000;
const settle = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

/** A fresh start of the app, with TMDB's answers by path. Null is a failed request. */
async function startApp(t: any, answers: Record<string, unknown> = {}) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  localStorage.clear();
  const asked: string[] = [];
  (globalThis as any).fixtureTmdbGet = async (key: string, path: string) => {
    asked.push(`${key} ${path}`);
    return answers[path] ?? null;
  };
  return { ids: await load(), asked, answers };
}

test("a card on screen gets its id once TMDB answers again", async (t: any) => {
  const { ids, asked, answers } = await startApp(t);
  const seen: unknown[] = [];
  ids.subscribeTmdbImdb("tmdb:movie:1", () => seen.push(ids.tmdbImdbCached("tmdb:movie:1")));
  await ids.tmdbImdbId("key", "tmdb:movie:1");
  await ids.tmdbImdbId("key", "tmdb:movie:2");
  answers["movie/1/external_ids"] = { imdb_id: "tt1" };

  t.mock.timers.tick(2 * MINUTE);
  await settle();
  assert.deepEqual(seen, [null, "tt1"]);
  assert.equal(asked.length, 3, "the title that left the screen is not asked for");
});

test("an outage is asked about less and less often", async (t: any) => {
  const { ids, asked } = await startApp(t);
  ids.subscribeImdbTmdb("tt1", () => {});
  await ids.tmdbIdFromImdb("key", "tt1", "series");
  for (let minute = 0; minute < 120; minute += 1) {
    t.mock.timers.tick(MINUTE);
    await settle();
  }
  assert.ok(asked.length > 3 && asked.length < 12, `${asked.length} requests in two hours`);
});

test("coming back online asks at once", async (t: any) => {
  const { ids, answers } = await startApp(t);
  ids.subscribeTmdbImdb("tmdb:tv:1", () => {});
  await ids.tmdbImdbId("key", "tmdb:tv:1");
  answers["tv/1/external_ids"] = { imdb_id: "tt1" };
  online();
  await settle();
  assert.equal(ids.tmdbImdbCached("tmdb:tv:1"), "tt1");
});

test("a refused key is not tried again by itself", async (t: any) => {
  const { ids, asked } = await startApp(t);
  noteTmdbAnswer("revoked", 401, '{"status_code":7}');
  ids.subscribeTmdbImdb("tmdb:movie:1", () => {});
  await ids.tmdbImdbId("revoked", "tmdb:movie:1");
  t.mock.timers.tick(10 * MINUTE);
  await settle();
  assert.equal(asked.length, 1);
});

test("a new key does not wait for a request made with the old one", async (t: any) => {
  const { ids } = await startApp(t);
  const answer = (path: string) =>
    path.startsWith("find/") ? { movie_results: [{ id: 1 }] } : { imdb_id: "tt1" };
  let refuse: (value: null) => void = () => {};
  (globalThis as any).fixtureTmdbGet = (key: string, path: string) =>
    key === "old" ? new Promise((resolve) => (refuse = resolve)) : Promise.resolve(answer(path));

  const imdb = [ids.tmdbImdbId("old", "tmdb:movie:1"), ids.tmdbImdbId("new", "tmdb:movie:1")];
  refuse(null);
  assert.equal((await Promise.all(imdb))[1], "tt1");
  assert.equal(ids.tmdbImdbCached("tmdb:movie:1"), "tt1");

  const tmdb = [
    ids.tmdbIdFromImdb("old", "tt2", "movie"),
    ids.tmdbIdFromImdb("new", "tt2", "movie"),
  ];
  refuse(null);
  assert.equal((await Promise.all(tmdb))[1], "tmdb:movie:1");
  assert.equal(ids.tmdbFromImdbCached("tt2"), "tmdb:movie:1");
});

test("an answer in one direction also answers the other", async (t: any) => {
  const { ids, asked } = await startApp(t, {
    "movie/1/external_ids": { imdb_id: "tt1" },
    "find/tt2": { tv_results: [{ id: 2 }] },
  });
  await ids.tmdbImdbId("key", "tmdb:movie:1");
  assert.equal(await ids.tmdbIdFromImdb("key", "tt1", "movie"), "tmdb:movie:1");
  await ids.tmdbIdFromImdb("key", "tt2", "series");
  assert.equal(await ids.tmdbImdbId("key", "tmdb:tv:2"), "tt2");
  assert.equal(asked.length, 2);
});

test("an IMDb id that is both a film and a series gives the kind asked for", async (t: any) => {
  const both = { movie_results: [{ id: 1 }], tv_results: [{ id: 2 }] };
  const { ids, asked } = await startApp(t, {
    "find/tt1": both,
    "find/tt2": { movie_results: [{ id: 3 }] },
    "find/tt3": both,
    "movie/1/external_ids": { imdb_id: "tt3" },
  });
  const [film, series] = await Promise.all([
    ids.tmdbIdFromImdb("key", "tt1", "movie"),
    ids.tmdbIdFromImdb("key", "tt1", "series"),
  ]);
  assert.deepEqual([film, series], ["tmdb:movie:1", "tmdb:tv:2"]);
  assert.equal(asked.length, 1);

  // Only a film: a caller that takes it for a series still gets it, without asking twice.
  assert.equal(await ids.tmdbIdFromImdb("key", "tt2", "series"), "tmdb:movie:3");
  assert.equal(await ids.tmdbIdFromImdb("key", "tt2", "series"), "tmdb:movie:3");
  assert.equal(asked.length, 2);

  // The film's own page named its IMDb id first.
  await ids.tmdbImdbId("key", "tmdb:movie:1");
  assert.equal(await ids.tmdbIdFromImdb("key", "tt3", "series"), "tmdb:tv:2");

  t.mock.timers.tick(5_000);
  const saved = JSON.parse(localStorage.getItem("harbor.imdb.tmdb.v1") ?? "{}");
  assert.deepEqual(saved, { tt2: "tmdb:movie:3" });
});
