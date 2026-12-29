// One Harbor install, run as its own process so it has its own storage and module state.
const [serverUrl, platform, deviceId, name] = process.argv.slice(2);

class MemoryStorage {
  private readonly map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, String(v));
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  clear() {
    this.map.clear();
  }
}

const speed = Number(process.env.HARBOR_TEST_SPEED || 1);
if (speed > 1) {
  const now = Date.now.bind(Date);
  const start = now();
  Date.now = () => start + (now() - start) * speed;
}
const events = new EventTarget();
const g = globalThis as Record<string, any>;
g.localStorage = new MemoryStorage();
// A restarted device comes back with what it had stored.
for (const [k, v] of JSON.parse(process.env.HARBOR_TEST_STORAGE || "[]"))
  localStorage.setItem(k, v);
g.sessionStorage = new MemoryStorage();
g.window = Object.assign(events, {
  localStorage: g.localStorage,
  sessionStorage: g.sessionStorage,
  location: { href: "http://localhost/", origin: "http://localhost", search: "", hostname: "x" },
  // Sync waits on window timers. Tests of those waits run them faster.
  setTimeout: (fn: () => void, ms = 0) => setTimeout(fn, ms / speed),
  clearTimeout,
  setInterval: (fn: () => void, ms = 0) => setInterval(fn, ms / speed),
  clearInterval,
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
g.document = {
  images: [],
  getElementsByTagName: () => [],
  documentElement: {
    dataset: platform === "tv" ? { harborWebos: "" } : {},
    hasAttribute: () => false,
  },
  addEventListener() {},
  removeEventListener() {},
  visibilityState: "visible",
};
if (platform === "phone") {
  Object.defineProperty(g, "navigator", { value: { userAgent: "iPhone" }, configurable: true });
}
const realFetch = globalThis.fetch;
/** What the network does to the next requests: "ok", "offline", "hang" or an HTTP status. */
const net = { state: "ok" as string | number, requests: 0 };
g.fetch = (input: string, init?: RequestInit) => {
  net.requests += 1;
  if (net.state === "hang") return new Promise(() => {});
  if (net.state === "offline") return Promise.reject(new TypeError("Failed to fetch"));
  if (typeof net.state === "number")
    return Promise.resolve(new Response("{}", { status: net.state }));
  return realFetch(String(input).replace("https://harborcommunity.site", serverUrl), init);
};

const profileId = `p_${deviceId}_main`;
localStorage.setItem("harbor.device.id", deviceId);
const roster = {
  activeId: profileId,
  profiles: [
    {
      id: profileId,
      name,
      avatar: null,
      color: "blue",
      isPrimary: true,
      kid: null,
      hideContent: null,
      lockedTabs: null,
      settingsLinked: true,
      createdAt: 1,
    },
  ] as any[],
};
const savedRoster = localStorage.getItem("harbor.profiles.v1");
if (savedRoster) Object.assign(roster, JSON.parse(savedRoster));
const saveRoster = () => localStorage.setItem("harbor.profiles.v1", JSON.stringify(roster));
saveRoster();

const { DEFAULT } = await import("@/lib/settings/defaults");
const layout = await import("@/lib/layout-sync/store");
const { configureRosterStore } = await import("@/lib/profile-sync/roster-store");
const engine = await import("@/lib/profile-sync/engine");
const scheduler = await import("@/lib/profile-sync/scheduler");
await import("@/lib/layout-sync/register");
const secrets = await import("@/lib/secret-store");
const pairing = await import("@/lib/devices/account-pairing");
const trust = await import("@/lib/lan-trust");
const host = await import("@/lib/lan-trust-host");
const cards = await import("@/lib/devices/device-cards");
const network = await import("@/lib/devices/network");
const lists = await import("@/lib/custom-lists");
const pins = await import("@/lib/pinned-catalogs");
const manga = await import("@/lib/manga-progress");
const watched = await import("@/lib/watched-by");
const apply = await import("@/lib/settings-sync/apply-to-all");
const backup = await import("@/lib/profile-sync/backup-payload");
const syncedKeys = await import("@/lib/settings-sync/synced-keys");
const parked = await import("@/lib/profile-sync/parked");
const { noteProfileDeleted } = await import("@/lib/profile-sync/roster-section");
const copy = await import("@/lib/settings-sync/copy-platform");
const themes = await import("@/lib/custom-themes");
const chrome = await import("@/lib/player-chrome");
const status = await import("@/lib/profile-sync/status");
const auth = await import("@/lib/theme-auth");

const { changeStoredSettings } = await import("@/lib/settings/profile-store");
let settings: Record<string, any> = structuredClone(DEFAULT);
layout.configureLayoutStore({
  activeProfileId: () => roster.activeId,
  readActive: () => settings as never,
  write: (id, patch) => {
    if (id !== roster.activeId) return changeStoredSettings(id, patch);
    settings = { ...settings, ...patch };
    return true;
  },
});
configureRosterStore({
  read: () => roster.profiles,
  apply: (plan) => {
    roster.profiles = plan.replaceWith;
    saveRoster();
  },
});
await secrets.loadSecrets();
if (await pairing.prepareAccountPairing()) pairing.registerDevicesSection();

const signIn = (account: string | null, id = profileId) => {
  const key = `harbor.theme-session.${id}`;
  if (!account) {
    localStorage.removeItem(key);
    auth.reloadSession(true);
    return;
  }
  localStorage.setItem(
    key,
    JSON.stringify({
      token: `token-${account}`,
      refresh: "r",
      refreshedAt: Date.now(),
      user: { id: account, username: account },
    }),
  );
  auth.reloadSession(true);
};

const sync = async () => {
  const pulled = await engine.runPull();
  if (!pulled.ok) return pulled;
  for (let i = 0; i < 6; i += 1) {
    const changed = engine.queueChangedSections();
    const pushed = await engine.runPush();
    if (!pushed.ok) return pushed;
    if (!changed && pushed.accepted + pushed.rejected === 0) break;
  }
  await pairing.refreshAccountPairings();
  return pulled;
};

const stored = () =>
  JSON.stringify(
    Array.from({ length: localStorage.length }, (_, i) => {
      const key = localStorage.key(i)!;
      return [key, localStorage.getItem(key)];
    }),
  );

const run = new Function("ctx", "code", "with (ctx) { return eval(code); }");
const ctx = {
  layout,
  stored,
  roster,
  saveRoster,
  signIn,
  sync,
  engine,
  net,
  scheduler,
  pairing,
  trust,
  host,
  cards,
  network,
  lists,
  pins,
  manga,
  async prepareExtra() {
    const extras = await import("@/lib/layout-sync/portable-stores");
    extras.registerPortableStores();
    Object.assign(ctx, {
      playback: await import("@/lib/playback-history"),
      watchResume: await import("@/lib/resume"),
      learned: await import("@/lib/discover/store"),
      gamePrefs: await import("@/lib/games/library-preferences"),
      tvPins: await import("@/lib/iptv/pins"),
    });
  },
  async prepareMedia() {
    await import("./_indexeddb-stub");
    const ebooks = await import("@/lib/layout-sync/ebooks");
    const extensions = await import("@/lib/layout-sync/ebook-extensions");
    const music = await import("@/lib/layout-sync/music");
    const prefs = await import("@/lib/layout-sync/music-preferences");
    ebooks.registerEBooks();
    const ebookSettled = await extensions.prepareEBookExtensions();
    await prefs.prepareMusicPreferences();
    const db = { recents: [] as any[], likes: [] as any[], lists: [] as any[] };
    async function call(command: string, args: any = {}) {
      if (command === "music_get_recents") return structuredClone(db.recents);
      if (command === "music_add_recent") {
        db.recents = [args.track, ...db.recents.filter((t) => t.id !== args.track.id)].slice(0, 50);
        return;
      }
      if (command === "music_get_liked") return structuredClone(db.likes);
      if (command === "music_list_playlists") return structuredClone(db.lists);
      if (command === "music_set_liked") {
        db.likes = db.likes.filter((t) => t.id !== args.track.id);
        if (args.liked) db.likes.push(args.track);
        return;
      }
      if (command === "music_create_playlist") {
        const p = { id: crypto.randomUUID(), name: args.name, tracks: [] };
        db.lists.push(p);
        return structuredClone(p);
      }
      const p = db.lists.find((l) => l.id === args.playlistId);
      if (command === "music_delete_playlist") db.lists = db.lists.filter((l) => l !== p);
      else if (command === "music_add_tracks_to_playlist") p.tracks.push(...args.tracks);
      else if (command === "music_remove_from_playlist")
        p.tracks = p.tracks.filter((t: any) => t.id !== args.trackId);
      else if (command === "music_rename_playlist") p.name = args.name;
      else if (command === "music_reorder_playlist") {
        const index = p.tracks.findIndex((t: any) => t.id === args.trackId);
        p.tracks.splice(args.toIndex, 0, ...p.tracks.splice(index, 1));
      } else throw new Error(command);
      return structuredClone(p);
    }
    const library = music.registerMusicLibrary(call);
    await library.refresh();
    Object.assign(ctx, {
      db,
      library,
      ebookSettled,
      books: await import("@/lib/ebook/library"),
      reader: await import("@/lib/ebook/reader-state"),
      ebookSources: await import("@/lib/ebook/sources"),
      extensions: await import("@/lib/ebook/extensions"),
      blocks: await import("@/lib/music/artist-blocks"),
      pinnedLists: await import("@/lib/music/pinned-playlists"),
      artists: await import("@/lib/music/liked-artists"),
      pinsBySong: await import("@/lib/music/pinned-sources"),
      prefs: await import("@/lib/music/preferences"),
    });
  },
  async prepareManga() {
    await import("./_indexeddb-stub");
    const setup = await import("@/lib/layout-sync/manga-sources");
    await setup.prepareMangaSync();
    Object.assign(ctx, {
      setup,
      myRepo: await import("@/lib/manga/sources/mangayomi/repo"),
      myStore: await import("@/lib/manga/sources/mangayomi/store"),
      sources: await import("@/lib/manga/sources"),
      plugins: await import("@/lib/manga/plugins/store"),
      repos: await import("@/lib/manga/plugins/repos"),
    });
  },
  watched,
  apply,
  parked,
  backup,
  copy,
  themes,
  chrome,
  status,
  profileId,
  get settings() {
    return settings;
  },
  set: (patch: object) => {
    settings = { ...settings, ...patch };
  },
  /** What the page does when somebody removes a profile here. */
  removeProfile: (id: string) => {
    noteProfileDeleted(id);
    roster.profiles = roster.profiles.filter((p) => p.id !== id);
    saveRoster();
  },
  /** A change the user made, unlike `set`, which may also be a value that went missing. */
  edit: (patch: object) => {
    syncedKeys.noteKeyEdits(profileId, patch);
    settings = { ...settings, ...patch };
  },
};
process.on("message", async ({ id, code }: { id: number; code: string }) => {
  try {
    const value = await run(ctx, code);
    process.send!({ id, value: value === undefined ? null : JSON.parse(JSON.stringify(value)) });
  } catch (error) {
    process.send!({ id, error: String((error as Error)?.stack ?? error) });
  }
});
process.send!({ ready: true });
