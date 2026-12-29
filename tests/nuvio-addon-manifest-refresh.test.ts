import "./_localstorage-stub.ts";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";

const events: string[] = [];
let detail: unknown;
(globalThis as any).window.dispatchEvent = (e: CustomEvent) => {
  events.push(e.type);
  if (e.type === "harbor:addons-changed") detail = e.detail;
  return true;
};

const SAVED = "harbor.nuvio.manifest_cache.v1.";
const CHANGED = "harbor:addons-changed";
let account: string[] = [];
let accountOfTwo: string[] = [];
let version = "1.0.0";
let online = true;
let manifestRequests = 0;
let running = 0;
let mostAtOnce = 0;
let answer: ((url: string) => unknown) | null = null;
let listed: Promise<void> | null = null;
const held = new Map<string, Promise<void>>();

const reply = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  headers: new Headers(),
  json: async () => body,
  text: async () => JSON.stringify(body),
});
const manifest = (v: string) => ({
  id: "com.test.fixture",
  name: "Fixture",
  version: v,
  resources: ["stream"],
  types: ["movie"],
  catalogs: [],
});

(globalThis as any).fetch = async (input: any) => {
  const url = String(typeof input === "string" ? input : (input?.url ?? input));
  if (url.includes("/rest/v1/addons")) {
    const slot = Number(/profile_id=eq\.(\d+)/.exec(url)?.[1] ?? 1);
    const list = (slot === 1 ? account : accountOfTwo).map((u, i) => ({
      url: u,
      name: "Fixture",
      enabled: true,
      sort_order: i,
    }));
    await listed;
    return reply(list);
  }
  if (url.endsWith("/manifest.json")) {
    manifestRequests += 1;
    mostAtOnce = Math.max(mostAtOnce, ++running);
    await (held.get(url) ?? new Promise((resolve) => setImmediate(resolve)));
    running -= 1;
    return online ? reply(answer?.(url) ?? manifest(version)) : reply({}, 503);
  }
  return reply([]);
};

const { saveNuvioState } = await import("@/lib/nuvio/nuvio-client");
const { signOutNuvio } = await import("@/lib/nuvio/nuvio-auth");
const { addAddonToNuvio, fetchNuvioAddons } = await import("@/lib/nuvio/nuvio-sync");
const { fetchInstalledAddons, installAddon, installFromUrl, loadInstalled, uninstallAddon } =
  await import("@/lib/addon-store");
const { clearNuvioSlot } = await import("@/lib/nuvio/nuvio-slot");
const { addonAccepts } = await import("@/lib/addons");
const { resolveAddonOrigin } = await import("@/lib/nuvio/nuvio-addon-registry");
const { buildPickerConfigHash } = await import("@/lib/picker-cache");

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};
const versions = async () => (await fetchNuvioAddons()).map((a) => a.manifest.version);

// Each test uses its own address, since refresh times are kept for the whole session.
let copies = 0;
function open(profile = 1): void {
  localStorage.setItem("harbor.account-provider", "nuvio");
  saveNuvioState({
    activeProfileIndex: profile,
    session: {
      access_token: "fixture",
      token_type: "bearer",
      expires_in: 3600,
      refresh_token: "fixture",
      user: { id: "user-1", email: "test@example.com" } as any,
    },
    profiles: [1, 2].map((place) => ({
      id: `p${place}`,
      user_id: "user-1",
      profile_index: place,
      name: `Person ${place}`,
      avatar_color_hex: "#1E88E5",
      uses_primary_addons: false,
    })),
    lastSyncedAt: Date.now(),
  });
}

function signIn(saved?: string): string {
  localStorage.clear();
  open();
  accountOfTwo = [];
  listed = null;
  const url = `https://addon-${++copies}.example/manifest.json`;
  account = [url];
  if (saved) localStorage.setItem(SAVED + url, JSON.stringify(manifest(saved)));
  version = "2.0.0";
  online = true;
  answer = null;
  manifestRequests = 0;
  mostAtOnce = 0;
  events.length = 0;
  return url;
}

function another(saved: string): string {
  const url = `https://addon-${++copies}.example/manifest.json`;
  account.push(url);
  localStorage.setItem(SAVED + url, JSON.stringify(manifest(saved)));
  return url;
}
const announced = () => events.filter((e) => e === CHANGED).length;
const savedVersion = (url: string) => JSON.parse(localStorage.getItem(SAVED + url) ?? "{}").version;

/** Keeps the answer of an address, or of the account, back until it is let go. */
function hold(url?: string): () => void {
  let letGo = () => {};
  const wait = new Promise<void>((resolve) => (letGo = resolve));
  if (url) held.set(url, wait);
  else listed = wait;
  return letGo;
}
/** Every name in the storage under which an address, or a part of one, can still be read. */
const namesWith = (text: string) =>
  Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter((name) =>
    (name + localStorage.getItem(name)).includes(text),
  );
const hostOf = (url: string) => new URL(url).host;

for (const [name, update] of [
  ["installFromUrl", (url: string) => installFromUrl(url)],
  ["installAddon", (url: string) => installAddon("com.test.fixture", url)],
] as const) {
  test(`${name}: an updated addon keeps its new version`, async () => {
    const url = signIn("1.0.0");
    await update(url);
    assert.deepEqual(
      (await fetchInstalledAddons()).map((a) => a.manifest.version),
      ["2.0.0"],
    );
    await settle();
    assert.equal(manifestRequests, 1, "the manifest it just fetched is not asked for again");
  });
}

test("a list still loading does not bring the old manifest back", async () => {
  const url = signIn("1.0.0");
  const slow = `https://addon-${++copies}.example/manifest.json`;
  let finishRefresh = () => {};
  let finishSlow = () => {};
  held.set(url, new Promise((resolve) => (finishRefresh = resolve)));
  held.set(slow, new Promise((resolve) => (finishSlow = resolve)));

  assert.deepEqual(await versions(), ["1.0.0"]);
  account = [url, slow];
  const loading = versions();
  await settle();
  finishRefresh();
  await settle();
  assert.equal(events.filter((e) => e === CHANGED).length, 1);
  const reloaded = versions();
  finishSlow();
  await loading;
  assert.deepEqual(await reloaded, ["2.0.0", "2.0.0"]);
});

test("an old saved manifest is used at once, then refreshed and announced once", async () => {
  signIn("1.0.0");
  assert.deepEqual(await versions(), ["1.0.0"], "opening a list never waits for the refresh");
  await settle();
  assert.equal(events.filter((e) => e === CHANGED).length, 1);
  assert.deepEqual(await versions(), ["2.0.0"]);
  await settle();
  assert.equal(manifestRequests, 1, "the reload it causes does not ask again");
  assert.equal(events.filter((e) => e === CHANGED).length, 1);
});

test("an unchanged manifest is refreshed quietly", async () => {
  signIn("2.0.0");
  await versions();
  await settle();
  assert.equal(manifestRequests, 1);
  assert.equal(events.includes(CHANGED), false);
});

test("an addon that is down keeps its saved manifest", async () => {
  const url = signIn("1.0.0");
  online = false;
  await versions();
  await settle();
  assert.deepEqual(await versions(), ["1.0.0"]);
  assert.equal(JSON.parse(localStorage.getItem(SAVED + url)!).version, "1.0.0");
  assert.equal(events.includes(CHANGED), false);
  assert.equal(manifestRequests, 1, "it is not asked again on every read");
});

test("a new addon that is down is asked once per read", async () => {
  signIn();
  online = false;
  await fetchNuvioAddons();
  await settle();
  assert.equal(manifestRequests, 1);
  online = true;
  assert.deepEqual(await versions(), ["2.0.0"], "it is picked up as soon as it answers");
});

test("a long session picks up a later update", async (t: any) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  signIn("2.0.0");
  await versions();
  await settle();
  version = "3.0.0";
  t.mock.timers.tick(60 * 60_000);
  await versions();
  await settle();
  assert.deepEqual(await versions(), ["3.0.0"]);
});

test("updating an addon while a list loads does not bring its old version back", async () => {
  const url = signIn("1.0.0");
  const slow = `https://addon-${++copies}.example/manifest.json`;
  let finishSlow = () => {};
  held.set(slow, new Promise((resolve) => (finishSlow = resolve)));
  account = [url, slow];
  const loading = versions();
  await settle();
  await installFromUrl(url);
  const reloaded = versions();
  finishSlow();
  await loading;
  assert.deepEqual(await reloaded, ["2.0.0", "2.0.0"]);
});

test("signing out during a refresh leaves nothing behind", async () => {
  const url = signIn("1.0.0");
  let finish = () => {};
  held.set(url, new Promise((resolve) => (finish = resolve)));
  await versions();
  localStorage.clear();
  saveNuvioState({ activeProfileIndex: 1, session: null, profiles: [], lastSyncedAt: null });
  finish();
  await settle();
  assert.equal(localStorage.getItem(SAVED + url), null);
  assert.equal(events.includes(CHANGED), false);
});

test("an answer from something else keeps the saved manifest", async () => {
  for (const other of [
    { id: "org.other.addon", name: "Domain for sale" },
    { id: "com.test.fixture", name: "Fixture", version: "2.0.0" },
  ]) {
    const url = signIn("1.0.0");
    answer = () => other;
    await versions();
    await settle();
    assert.equal(JSON.parse(localStorage.getItem(SAVED + url)!).version, "1.0.0");
    assert.equal(events.includes(CHANGED), false);
  }
});

test("another key order or a field Harbor does not read is not a change", async () => {
  signIn("1.0.0");
  answer = () => ({
    servedAt: Date.now(),
    ...Object.fromEntries(Object.entries(manifest("1.0.0")).reverse()),
  });
  await versions();
  await settle();
  assert.equal(manifestRequests, 1);
  assert.equal(events.includes(CHANGED), false);
});

test("an update that there is no room to save is still used, and announced once", async (t: any) => {
  const url = signIn("1.0.0");
  const write = localStorage.setItem.bind(localStorage);
  t.mock.method(localStorage, "setItem", (key: string, value: string) => {
    if (key === SAVED + url) throw new DOMException("The storage is full", "QuotaExceededError");
    write(key, value);
  });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  await versions();
  await settle();
  assert.deepEqual(await versions(), ["2.0.0"]);
  t.mock.timers.tick(60 * 60_000);
  await versions();
  await settle();
  assert.equal(manifestRequests, 2);
  assert.equal(announced(), 1);
});

test("an addon that was down for a moment is asked again within the hour", async (t: any) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  signIn("1.0.0");
  online = false;
  await versions();
  await settle();
  online = true;
  t.mock.timers.tick(5 * 60_000);
  await versions();
  await settle();
  assert.deepEqual(await versions(), ["2.0.0"]);
});

test("a slow addon does not hold back the news of the others", async (t: any) => {
  signIn("1.0.0");
  let finish = () => {};
  held.set(another("2.0.0"), new Promise((resolve) => (finish = resolve)));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await versions();
  await settle();
  t.mock.timers.tick(2_000);
  assert.equal(announced(), 1);
  finish();
  await settle();
  assert.equal(announced(), 1, "nothing else changed");
});

test("many addons are looked up a few at a time and announced together", async () => {
  signIn("1.0.0");
  for (let i = 0; i < 11; i++) another("1.0.0");
  await versions();
  await settle();
  await settle();
  assert.equal(manifestRequests, 12);
  assert.ok(mostAtOnce <= 4, `${mostAtOnce} at once`);
  assert.equal(announced(), 1);
});

for (const [name, nuvioCopy] of [
  ["follows", "1.0.0"],
  ["catches up when only the Nuvio copy was new", "2.0.0"],
] as const) {
  test(`the manifest kept with an installed addon ${name}`, async (t: any) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const url = signIn();
    version = "1.0.0";
    await installFromUrl(url);
    const kept = () => loadInstalled().map((a) => a.manifest?.version);
    assert.deepEqual(kept(), ["1.0.0"]);
    localStorage.setItem(SAVED + url, JSON.stringify(manifest(nuvioCopy)));
    events.length = 0;
    version = "2.0.0";
    t.mock.timers.tick(60 * 60_000);
    await versions();
    await settle();
    assert.deepEqual(kept(), ["2.0.0"]);
    assert.equal(announced(), 1);
  });
}

test("a removed addon leaves no manifest, not even one still on its way", async () => {
  const url = signIn("1.0.0");
  let finish = () => {};
  held.set(url, new Promise((resolve) => (finish = resolve)));
  await versions();
  await uninstallAddon("com.test.fixture", url);
  assert.equal(localStorage.getItem(SAVED + url), null);
  finish();
  await settle();
  assert.equal(localStorage.getItem(SAVED + url), null);
});

test("sources kept from before an addon was updated are not shown for it", () => {
  const key = (addon: object) =>
    buildPickerConfigHash({
      addons: [{ transportUrl: "https://a.example/manifest.json", manifest: addon as any }],
      debridAccounts: [],
      scraperKeys: [],
      filterMode: "strict",
    });
  assert.equal(key(manifest("1.0.0")), key(manifest("1.0.0")));
  assert.notEqual(key(manifest("1.0.0")), key(manifest("2.0.0")));
  assert.notEqual(
    key(manifest("1.0.0")),
    key({ ...manifest("1.0.0"), types: ["movie", "series"] }),
  );
});

for (const [when, waitsFor] of [
  ["the manifest of a new addon", "manifest"],
  ["the list of the account", "list"],
] as const) {
  test(`signing out while ${when} is on its way leaves no address behind`, async () => {
    const url = signIn();
    const letGo = hold(waitsFor === "manifest" ? url : undefined);
    const loading = fetchNuvioAddons();
    await settle();
    await signOutNuvio();
    letGo();
    assert.deepEqual(await loading, [], "nobody gets add-ons of an account that is gone");
    await settle();
    assert.deepEqual(namesWith(hostOf(url)), []);
    assert.equal(manifestRequests, waitsFor === "manifest" ? 1 : 0);
  });
}

test("who signs in again does not wait for the list of before", async () => {
  const slow = signIn();
  const letGo = hold(slow);
  void fetchNuvioAddons();
  await settle();
  await signOutNuvio();
  open();
  const now = `https://addon-${++copies}.example/manifest.json`;
  account = [now];
  const list = await Promise.race([fetchNuvioAddons(), settle()]);
  letGo();
  await settle();
  assert.deepEqual(
    list?.map((a) => a.transportUrl),
    [now],
  );
  assert.deepEqual(namesWith(hostOf(slow)), []);
});

test("signing out forgets when addons were checked, and what there was no room for", async (t: any) => {
  const url = signIn("1.0.0");
  const write = localStorage.setItem.bind(localStorage);
  let full = true;
  t.mock.method(localStorage, "setItem", (key: string, value: string) => {
    if (full && key === SAVED + url) throw new DOMException("full", "QuotaExceededError");
    write(key, value);
  });
  await versions();
  await settle();
  assert.deepEqual(await versions(), ["2.0.0"], "it is only in memory");
  await signOutNuvio();
  full = false;
  open();
  version = "3.0.0";
  assert.deepEqual(await versions(), ["3.0.0"]);
});

for (const [name, broken] of [
  ["catalogs", { catalogs: [null] }],
  ["catalogs that are no list", { catalogs: { id: "top" } }],
  ["resources", { resources: [123] }],
  ["resources with broken types", { resources: [{ name: "stream", types: [null] }] }],
  ["types", { types: [7] }],
  ["id prefixes", { idPrefixes: [null] }],
] as const) {
  test(`an answer with broken ${name} keeps the saved manifest and is asked for again soon`, async (t: any) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const whole = {
      ...manifest("1.0.0"),
      catalogs: [{ id: "top", type: "movie", name: "Top" }],
      idPrefixes: ["tt"],
    };
    const url = signIn("1.0.0");
    localStorage.setItem(SAVED + url, JSON.stringify(whole));
    answer = () => ({ ...whole, version: "2.0.0", ...broken });
    await versions();
    await settle();
    assert.deepEqual(JSON.parse(localStorage.getItem(SAVED + url)!), whole);
    assert.equal(announced(), 0);
    answer = () => ({ ...whole, version: "2.0.0" });
    t.mock.timers.tick(5 * 60_000);
    await versions();
    await settle();
    assert.deepEqual(await versions(), ["2.0.0"]);
  });
}

test("a new addon whose first answer is broken is asked again soon", async (t: any) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  signIn();
  answer = () => ({ ...manifest("2.0.0"), resources: [null] });
  const resources = async () => (await fetchNuvioAddons())[0].manifest.resources;
  assert.deepEqual(await resources(), []);
  answer = null;
  t.mock.timers.tick(5 * 60_000);
  await resources();
  await settle();
  assert.deepEqual(await resources(), ["stream"]);
});

test("one broken entry does not stop an update, nor does it get in", async () => {
  const url = signIn("1.0.0");
  answer = () => ({
    ...manifest("2.0.0"),
    resources: [null, "stream", { name: "meta", types: ["movie", 5] }, 7],
    catalogs: [null, { id: "top", type: "movie", name: "Top" }],
    description: { en: "Fixture" },
  });
  await versions();
  await settle();
  const { resources, catalogs, description } = JSON.parse(localStorage.getItem(SAVED + url)!);
  assert.deepEqual(resources, ["stream", { name: "meta", types: ["movie"] }]);
  assert.deepEqual(
    catalogs.map((c: { id: string }) => c.id),
    ["top"],
  );
  assert.equal(description, undefined);
  const [addon] = await fetchNuvioAddons();
  assert.ok(addonAccepts(addon, "meta", "movie", "tt1"), "and nobody trips over it");
});

test("an addon that takes its catalogs away is followed", async () => {
  const url = signIn("1.0.0");
  localStorage.setItem(
    SAVED + url,
    JSON.stringify({
      ...manifest("1.0.0"),
      catalogs: [{ id: "top", type: "movie", name: "Top" }],
    }),
  );
  await versions();
  await settle();
  assert.deepEqual(JSON.parse(localStorage.getItem(SAVED + url)!).catalogs, []);
});

test("a check that ends after an addon was updated does not put the older version back", async (t: any) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const url = signIn("1.0.0");
  const letGo = hold(url);
  await versions();
  await settle();
  await addAddonToNuvio(1, { url, name: "Fixture", manifest: manifest("3.0.0") });
  letGo();
  await settle();
  assert.equal(savedVersion(url), "3.0.0");
  assert.equal(announced(), 0);
});

test("a first load that ends after an addon was updated uses the newer version", async () => {
  const url = signIn();
  const letGo = hold(url);
  const loading = versions();
  await settle();
  await addAddonToNuvio(1, { url, name: "Fixture", manifest: manifest("3.0.0") });
  letGo();
  assert.deepEqual(await loading, ["3.0.0"]);
  assert.equal(savedVersion(url), "3.0.0");
});

test("an addon removed while it loads for the first time leaves no manifest", async () => {
  const url = signIn();
  const letGo = hold(url);
  const loading = fetchNuvioAddons();
  await settle();
  account = [];
  await uninstallAddon("com.test.fixture", url);
  letGo();
  await loading;
  await settle();
  assert.equal(localStorage.getItem(SAVED + url), null);
});

test("setting the clock back does not stop the checks", async (t: any) => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now });
  signIn("2.0.0");
  await versions();
  await settle();
  version = "3.0.0";
  t.mock.timers.setTime(now - 24 * 60 * 60_000);
  await versions();
  await settle();
  assert.deepEqual(await versions(), ["3.0.0"]);
});

test("a newer manifest says that nothing but the manifest is new", async () => {
  signIn("1.0.0");
  await versions();
  await settle();
  assert.equal(announced(), 1);
  assert.deepEqual(detail, { updated: true });
});

test("nobody hears of newer manifests after signing out", async (t: any) => {
  signIn("1.0.0");
  const letGo = hold(another("2.0.0"));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await versions();
  await settle();
  await signOutNuvio();
  events.length = 0;
  t.mock.timers.tick(2_000);
  letGo();
  await settle();
  assert.equal(announced(), 0);
});

test("an addon that another device removed leaves no manifest, unless somebody else has it", async () => {
  const gone = signIn("2.0.0");
  const shared = another("2.0.0");
  const stays = another("2.0.0");
  accountOfTwo = [shared];
  await versions();
  await fetchNuvioAddons(2);
  await settle();
  account = [stays];
  await versions();
  await settle();
  assert.equal(localStorage.getItem(SAVED + gone), null);
  assert.equal(savedVersion(shared), "2.0.0");
  assert.equal(savedVersion(stays), "2.0.0");
});

test("a deleted profile takes the manifests of its addons along", async () => {
  const shared = signIn("2.0.0");
  const theirs = `https://addon-${++copies}.example/manifest.json`;
  accountOfTwo = [shared, theirs];
  await versions();
  await fetchNuvioAddons(2);
  assert.equal(savedVersion(theirs), "2.0.0");
  clearNuvioSlot(2);
  assert.deepEqual(namesWith(hostOf(theirs)), []);
  assert.equal(savedVersion(shared), "2.0.0");
});

test("the last addon that another device removed is gone at once", async () => {
  const url = signIn("2.0.0");
  await versions();
  account = [];
  assert.deepEqual(await versions(), []);
  await settle();
  assert.deepEqual(namesWith(hostOf(url)), []);
});

test("a list that ends late does not say where the addons of now come from", async () => {
  const slow = signIn();
  const letGo = hold(slow);
  void fetchNuvioAddons();
  await settle();
  const now = `https://addon-${++copies}.example/manifest.json`;
  account = [now];
  await uninstallAddon("com.test.fixture", slow);
  await versions();
  letGo();
  await settle();
  assert.equal(resolveAddonOrigin(now), "nuvio");
  assert.deepEqual(namesWith(hostOf(slow)), []);
});

test("the list of another person does not say where the addons of this one come from", async () => {
  const mine = signIn();
  const theirs = `https://addon-${++copies}.example/manifest.json`;
  accountOfTwo = [theirs];
  const letGo = hold(theirs);
  open(2);
  void fetchNuvioAddons();
  await settle();
  open(1);
  await versions();
  letGo();
  await settle();
  assert.equal(resolveAddonOrigin(mine), "nuvio");
  assert.equal(resolveAddonOrigin(theirs), "custom");
});
