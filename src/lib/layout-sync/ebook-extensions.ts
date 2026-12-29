import {
  browseEBookRepo,
  loadEBookExtensions,
  ebookRepoUrls,
  installedEBookPlugins,
  installEBookPlugin,
  removeEBookPlugin,
  setEBookPluginEnabled,
  saveEBookRepo,
} from "@/lib/ebook/extensions";
import {
  addEBookGutendex,
  addEBookHtmlSource,
  listEBookSources,
  removeEBookSource,
  parseEBookSourceConfig,
  sourceId,
  type EBookHtmlSourceConfig,
} from "@/lib/ebook/sources";
import { GUTENDEX_BASE } from "@/lib/ebook/gutendex";
import { mediaDoc, registerMediaStore, same } from "./media-store";
import { ownsDeviceStores } from "./owner";
import { portableImage } from "./portable-image";
import { portableSourcePath, portableSourceUrl } from "./portable-source";

type Entry =
  | { kind: "repo" }
  | { kind: "plugin"; repo: string; hash: string; enabled: boolean }
  | { kind: "html"; config: EBookHtmlSourceConfig }
  | { kind: "gutendex" };
const gutenberg = sourceId("gutendex", GUTENDEX_BASE);

function clean(key: string, entry: Entry): Entry | undefined {
  if (!entry) return;
  if (
    entry.kind === "repo" &&
    key.startsWith("repo:") &&
    key.length <= 256 &&
    portableSourceUrl(key.slice(5))
  )
    return { kind: "repo" };
  if (
    entry.kind === "plugin" &&
    /^plugin:[\w.-]{1,180}$/.test(key) &&
    portableSourceUrl(entry.repo) &&
    typeof entry.hash === "string" &&
    /^[a-f0-9]{64}$/.test(entry.hash) &&
    typeof entry.enabled === "boolean"
  )
    return { kind: "plugin", repo: entry.repo, hash: entry.hash, enabled: entry.enabled };
  if (entry.kind === "gutendex" && key === gutenberg) return { kind: "gutendex" };
  if (entry.kind !== "html") return;
  try {
    const c = parseEBookSourceConfig(JSON.stringify(entry.config));
    if (
      !portableSourceUrl(c.baseUrl) ||
      sourceId("html", c.baseUrl) !== key ||
      Object.keys(c.headers ?? {}).length
    )
      return;
    if (![c.popularPath, c.searchPath].every(portableSourcePath)) return;
    const text = (v: unknown) => (typeof v === "string" ? v : undefined);
    return {
      kind: "html",
      config: {
        name: c.name,
        baseUrl: c.baseUrl,
        iconUrl: portableImage(c.iconUrl),
        popularPath: c.popularPath,
        searchPath: c.searchPath,
        list: {
          item: c.list.item,
          title: c.list.title,
          link: c.list.link,
          cover: text(c.list.cover),
        },
        detail: c.detail
          ? {
              title: text(c.detail.title),
              cover: text(c.detail.cover),
              description: text(c.detail.description),
              author: text(c.detail.author),
              status: text(c.detail.status),
            }
          : undefined,
        chapters: {
          item: c.chapters.item,
          link: c.chapters.link,
          title: text(c.chapters.title),
          chapter: text(c.chapters.chapter),
          volume: text(c.chapters.volume),
          volumeTitle: text(c.chapters.volumeTitle),
          date: text(c.chapters.date),
          views: text(c.chapters.views),
        },
        content: { body: c.content.body },
      },
    };
  } catch {
    return;
  }
}

function snapshot() {
  const items: Record<string, Entry> = {};
  function add(key: string, value: Entry) {
    const safe = clean(key, value);
    if (safe) items[key] = safe;
  }
  for (const source of listEBookSources()) {
    if (source.kind === "gutendex") add(source.id, { kind: "gutendex" });
    if (source.kind === "html" && source.config)
      add(source.id, { kind: "html", config: source.config });
  }
  for (const repo of ebookRepoUrls()) add("repo:" + repo, { kind: "repo" });
  for (const p of installedEBookPlugins())
    add("plugin:" + p.id, { kind: "plugin", repo: p.repoUrl, hash: p.hash, enabled: p.enabled });
  return mediaDoc(items);
}

export async function prepareEBookExtensions() {
  await loadEBookExtensions();
  return registerMediaStore<Entry>("ebookextensions", {
    read: (profile) => (ownsDeviceStores(profile) ? snapshot() : null),
    apply: (_profile, doc, current) => {
      const local = snapshot();
      const keys = [...new Set([...Object.keys(doc.items), ...Object.keys(local.items)])].filter(
        (k) => !(doc.partial && !doc.items[k]) && !same(local.items[k], doc.items[k]),
      );
      if (!keys.length) return true;
      return (async () => {
        const repos = new Map<string, ReturnType<typeof browseEBookRepo>>();
        let failed = false;
        for (const key of keys) {
          const before = local.items[key];
          const after = clean(key, doc.items[key]);
          const valid = () => current() && same(before, snapshot().items[key]);
          if (!valid() || (!after && doc.items[key])) continue;
          try {
            if (key.startsWith("repo:")) await saveEBookRepo(key.slice(5), !!after);
            else if (key.startsWith("plugin:")) {
              const id = key.slice(7);
              const old = installedEBookPlugins().find((p) => p.id === id);
              if (!after) await removeEBookPlugin(id);
              else if (after.kind === "plugin") {
                if (old && old.repoUrl !== after.repo) continue;
                if (old?.hash === after.hash) await setEBookPluginEnabled(id, after.enabled);
                else {
                  if (!repos.has(after.repo)) repos.set(after.repo, browseEBookRepo(after.repo));
                  const manifest = (await repos.get(after.repo))?.plugins.find((p) => p.id === id);
                  if (!manifest || !portableSourceUrl(new URL(manifest.entry, after.repo).href))
                    throw new Error("Extension unavailable");
                  await installEBookPlugin(manifest, after.repo, {
                    hash: after.hash,
                    enabled: after.enabled,
                    current: valid,
                  });
                }
              }
            } else if (!after) removeEBookSource(key);
            else if (!before && listEBookSources().some((s) => s.id === key)) continue;
            else if (after.kind === "gutendex" && !addEBookGutendex()) failed = true;
            else if (after.kind === "html" && !addEBookHtmlSource(after.config)) failed = true;
          } catch {
            failed = true;
          }
        }
        if (failed) throw new Error("Incomplete ebook restore");
      })();
    },
  });
}
