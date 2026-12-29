import {
  customMangaId,
  readCustom,
  replaceCustomMangaSources,
  type MangaSource,
} from "@/lib/manga/sources";
import { parseHtmlConfig, type HtmlSourceConfig } from "@/lib/manga/sources/html";
import { portableSourcePath, portableSourceUrl } from "./portable-source";
import {
  installedPluginsSync,
  loadInstalledPlugins,
  pluginsLoaded,
  saveRepoUrl,
  deleteRepoUrl,
  savePlugin,
} from "@/lib/manga/plugins/store";
import { loadRepos, repoUrlsSync } from "@/lib/manga/plugins/repos";
import { fetchPluginSource, fetchRepo } from "@/lib/manga/plugins/repo";
import { uninstallPlugin } from "@/lib/manga/plugins/lifecycle";
import { disposePlugin } from "@/lib/manga/plugins/runtime";
import {
  loadMangayomiSources,
  mangayomiLoaded,
  mangayomiSourcesSync,
  saveMangayomiSource,
} from "@/lib/manga/sources/mangayomi/store";
import { disposeMangayomiSource, removeMangayomiRecord } from "@/lib/manga/sources/mangayomi";
import {
  fetchMangayomiIndex,
  fetchMangayomiSource,
  mangayomiEntryId,
} from "@/lib/manga/sources/mangayomi/repo";
import { boundAccount } from "@/lib/profile-sync/revs";
import { syncEnabled } from "@/lib/profile-sync/preference";
import { REMOTE_PREFIX, readJson, removeKey } from "@/lib/profile-sync/keys";
import { setItemWithRecovery } from "@/lib/storage-recovery";
import { type RecordDoc } from "@/lib/profile-sync/record-doc";
import { portableImage } from "./portable-image";
import { registerMangaSourceStore } from "./stores";

type Extension = {
  kind: "plugin" | "mangayomi";
  repo: string;
  hash: string;
  enabled: boolean;
  hasTags: boolean;
};
type Entry =
  | Extension
  | { kind: "repo" }
  | { kind: "html"; config: HtmlSourceConfig }
  | { kind: "suwayomi"; baseUrl: string; name: string };
export type MangaSetupEntry = Entry;
type Items = Record<string, Entry>;
type Change = { before?: Entry; after?: Entry };
const PENDING = REMOTE_PREFIX + "manga.pending";
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function clean(key: string, entry: Entry): Entry | undefined {
  if (!entry || typeof entry !== "object") return;
  if (entry.kind === "repo") {
    if (key.length <= 256 && key.startsWith("repo:") && portableSourceUrl(key.slice(5)))
      return { kind: "repo" };
    return;
  }
  if (entry.kind === "plugin" || entry.kind === "mangayomi") {
    if (
      !key.startsWith(entry.kind + ":") ||
      !/^[\w.-]{1,180}$/.test(key.slice(entry.kind.length + 1)) ||
      !portableSourceUrl(entry.repo) ||
      typeof entry.hash !== "string" ||
      !/^[a-f0-9]{64}$/.test(entry.hash) ||
      typeof entry.enabled !== "boolean"
    )
      return;
    return {
      kind: entry.kind,
      repo: entry.repo,
      hash: entry.hash,
      enabled: entry.enabled,
      hasTags: entry.hasTags === true,
    };
  }
  if (entry.kind === "suwayomi") {
    if (
      !portableSourceUrl(entry.baseUrl) ||
      new URL(entry.baseUrl).pathname !== "/" ||
      key !== customMangaId("suwayomi", entry.baseUrl) ||
      typeof entry.name !== "string"
    )
      return;
    return { kind: "suwayomi", baseUrl: entry.baseUrl, name: entry.name };
  }
  if (entry.kind !== "html") return;
  const config = parseHtmlConfig(JSON.stringify(entry.config));
  if (
    !config ||
    !portableSourceUrl(config.baseUrl) ||
    key !== customMangaId("html", config.baseUrl) ||
    Object.keys(config.headers ?? {}).length ||
    config.chapters.listUrl
  )
    return;
  if (
    ![config.popularPath, config.searchPath, config.pages.pathSuffix ?? ""].every(
      portableSourcePath,
    )
  )
    return;
  config.iconUrl = portableImage(config.iconUrl);
  return { kind: "html", config };
}

function customEntry(source: MangaSource) {
  if (source.kind === "html" && source.config)
    return clean(source.id, { kind: "html", config: source.config });
  if (source.kind === "suwayomi")
    return clean(source.id, { kind: "suwayomi", baseUrl: source.baseUrl, name: source.name });
  return undefined;
}

function snapshot(only?: string): Items {
  const items: Items = {};
  if (!only)
    for (const s of readCustom()) {
      const entry = customEntry(s);
      if (entry) items[s.id] = entry;
    }
  for (const url of repoUrlsSync())
    if ((!only || only === "repo:" + url) && url.length <= 251 && portableSourceUrl(url))
      items["repo:" + url] = { kind: "repo" };
  for (const [kind, records] of [
    ["plugin", installedPluginsSync()],
    ["mangayomi", mangayomiSourcesSync()],
  ] as const) {
    for (const p of records) {
      const key = kind + ":" + p.id;
      if (only && key !== only) continue;
      const entry = clean(key, {
        kind,
        repo: p.repoUrl,
        hash: p.hash,
        enabled: p.enabled,
        hasTags: p.hasTags,
      });
      if (entry) items[key] = entry;
    }
  }
  return items;
}

// A download can span several scans or a restart. Until it succeeds, advertise
// the requested installation unless the user has changed it locally.
function pending(): Record<string, Change> {
  return readJson(PENDING, {});
}

export function readMangaSetup(): RecordDoc<Entry> {
  const items = snapshot();
  for (const [key, change] of Object.entries(pending())) {
    if (!same(items[key], change.before)) continue;
    if (!change.after) delete items[key];
    else {
      const entry = clean(key, change.after);
      if (entry) items[key] = entry;
    }
  }
  return {
    v: 1,
    items: Object.fromEntries(Object.entries(items).sort(([a], [b]) => (a < b ? -1 : 1))),
  };
}

function savePending(changes: Record<string, Change>) {
  if (Object.keys(changes).length) return setItemWithRecovery(PENDING, JSON.stringify(changes));
  removeKey(PENDING);
  return true;
}

function downloads() {
  const native = new Map<string, ReturnType<typeof fetchRepo>>();
  const foreign = new Map<string, ReturnType<typeof fetchMangayomiIndex>>();
  return async (id: string, entry: Extension, current: () => boolean) => {
    const { repo, hash, enabled, hasTags } = entry;
    if (entry.kind === "plugin") {
      const old = installedPluginsSync().find((p) => p.id === id);
      if (old && old.repoUrl !== repo) return;
      let plugin = old;
      if (!plugin || plugin.hash !== hash) {
        if (!native.has(repo)) native.set(repo, fetchRepo(repo));
        const manifest = (await native.get(repo))?.plugins.find((p) => p.id === id);
        if (!manifest || !portableSourceUrl(new URL(manifest.entry, repo).href)) return;
        plugin = await fetchPluginSource(manifest, repo);
      }
      if (plugin.hash !== hash || !current()) return;
      disposePlugin(id);
      await savePlugin({ ...plugin, enabled, hasTags, config: old?.config });
    } else {
      let record = mangayomiSourcesSync().find((p) => p.id === id);
      if (record && record.repoUrl !== repo) return;
      if (!record || record.hash !== hash) {
        if (!foreign.has(repo)) foreign.set(repo, fetchMangayomiIndex(repo));
        const manifest = (await foreign.get(repo))?.find((p) => mangayomiEntryId(p, repo) === id);
        if (!manifest || !portableSourceUrl(new URL(manifest.sourceCodeUrl, repo).href)) return;
        record = await fetchMangayomiSource(manifest, repo);
      }
      if (record.hash !== hash || !current()) return;
      disposeMangayomiSource(id);
      await saveMangayomiSource({ ...record, enabled, hasTags });
    }
  };
}

let applying = Promise.resolve();

export function mangaSetupSettled() {
  return applying;
}

async function applyChanges(account: string) {
  const install = downloads();
  for (const [key, change] of Object.entries(pending())) {
    const current = () =>
      syncEnabled() &&
      boundAccount() === account &&
      same(change, pending()[key]) &&
      same(snapshot(key)[key], change.before);
    try {
      if (!current()) continue;
      const entry = change.after ?? change.before;
      if (!entry || !clean(key, entry)) continue;
      const id = key.slice(entry.kind.length + 1);
      if (entry.kind === "repo") {
        if (change.after) await saveRepoUrl(id);
        else await deleteRepoUrl(id);
        await loadRepos(true);
      } else if (entry.kind === "plugin" || entry.kind === "mangayomi") {
        if (change.after) await install(id, entry, current);
        else if (entry.kind === "plugin") await uninstallPlugin(id);
        else await removeMangayomiRecord(id);
      }
      const remaining = pending();
      if (same(remaining[key], change) && same(snapshot(key)[key], change.after)) {
        delete remaining[key];
        savePending(remaining);
      }
    } catch {
      // Keep this entry for the next full pull, independently of other repositories.
    }
  }
}

export function writeMangaSetup(doc: RecordDoc<Entry>): boolean {
  const local = snapshot();
  const custom = readCustom();
  const next = custom.filter(
    (s) =>
      !customEntry(s) || (doc.partial && !doc.items[s.id]) || same(local[s.id], doc.items[s.id]),
  );
  const changes: Record<string, Change> = doc.partial ? pending() : {};
  for (const key of new Set([...Object.keys(local), ...Object.keys(doc.items)])) {
    const before = local[key];
    const after = clean(key, doc.items[key]);
    if (!after && (doc.partial || key in doc.items)) {
      if (before && key in doc.items) return false;
      continue;
    }
    delete changes[key];
    if (after?.kind === "html" || after?.kind === "suwayomi") {
      if (next.some((s) => s.id === key)) continue;
      const data = after.kind === "html" ? after.config : after;
      next.push({
        id: key,
        kind: after.kind,
        baseUrl: data.baseUrl,
        name: data.name,
        builtin: false,
        ...(after.kind === "html" ? { config: after.config, iconUrl: after.config.iconUrl } : {}),
      });
    } else if (!same(before, after) && !key.startsWith("custom-")) changes[key] = { before, after };
  }
  if (!same(custom, next) && !replaceCustomMangaSources(next)) return false;
  if (!savePending(changes)) return false;
  if (Object.keys(changes).length) applying = applying.then(() => applyChanges(boundAccount()));
  return true;
}

export async function prepareMangaSync() {
  await Promise.all([loadInstalledPlugins(), loadMangayomiSources(), loadRepos(true)]);
  if (pluginsLoaded() && mangayomiLoaded())
    registerMangaSourceStore({ read: readMangaSetup, write: writeMangaSetup });
}
