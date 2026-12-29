import { persistCritical } from "@/lib/storage-recovery";
import { mergeRecordDocs } from "@/lib/profile-sync/record-doc";
import type { ProfileSectionKey } from "@/lib/profile-sync/types";
import { registerMediaStore, same, mediaDoc } from "./media-store";

export type Row = Record<string, unknown>;
export const object = (v: unknown): Row =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {};
export const array = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const id = (v: unknown): v is string =>
  typeof v === "string" &&
  v.length > 0 &&
  v.length <= 250 &&
  !/\p{Cc}/u.test(v) &&
  !/[/\\?#@]|%[a-f0-9]{2}|^(?:local|file|content|playback-private|rom|custom):/i.test(v) &&
  !Object.hasOwn(Object.prototype, v);
export const ids = (v: unknown) => array(v).filter(id);
export function pick(v: unknown, fields: string): Row {
  const r = object(v);
  return Object.fromEntries(
    fields.split(" ").flatMap((key) => {
      const val = r[key];
      return typeof val === "string" ||
        typeof val === "boolean" ||
        Number.isFinite(val) ||
        val === null
        ? [[key, val]]
        : [];
    }),
  );
}

type Project = (item: unknown, key: string) => unknown;
type Restore = (incoming: unknown, old: unknown, key: string) => unknown;
export type Codec = {
  encode: (raw: unknown) => Row;
  decode: (rows: Row, old: unknown) => unknown;
};
const replace: Restore = (v) => v;
export const overlay: Restore = (v, old) => ({ ...object(old), ...object(v) });
export function dictionary(
  project: Project,
  restore: Restore = replace,
  allowed: (key: string) => boolean = id,
): Codec {
  function encode(raw: unknown) {
    const rows: Row = {};
    for (const [key, v] of Object.entries(object(raw))) {
      if (!allowed(key) || Object.hasOwn(Object.prototype, key)) continue;
      const entry = project(v, key);
      if (entry !== undefined) rows[key] = entry;
    }
    return rows;
  }
  return {
    encode,
    decode: (rows, old) => {
      const out = { ...object(old) };
      const before = encode(old);
      for (const key of Object.keys(before)) delete out[key];
      for (const [key, v] of Object.entries(encode(rows))) {
        if (!Object.hasOwn(out, key))
          out[key] = same(before[key], v) ? object(old)[key] : restore(v, object(old)[key], key);
      }
      return out;
    },
  };
}

export function list(
  project: Project,
  keyOf: (v: unknown) => unknown = (v) => object(v).id,
  restore: Restore = replace,
): Codec {
  function encode(raw: unknown) {
    const rows: Row = {};
    for (const item of array(raw)) {
      const key = keyOf(item);
      if (!id(key)) continue;
      const entry = project(item, key);
      if (entry !== undefined) rows[key] = entry;
    }
    return rows;
  }
  return {
    encode,
    decode: (rows, old) => {
      const local = new Map(array(old).map((v) => [keyOf(v), v]));
      const excluded = array(old).filter((v) => !Object.hasOwn(encode([v]), String(keyOf(v))));
      const kept = new Set(excluded.map(keyOf));
      const out: unknown[] = [];
      for (const [key, value] of Object.entries(rows)) {
        const v = encode([value])[key];
        if (v !== undefined && id(key) && !kept.has(key)) out.push(restore(v, local.get(key), key));
      }
      return [...out, ...excluded];
    },
  };
}
export const strings = list(
  (v) => v,
  (v) => v,
);
export function settings(fields: string): Codec {
  const encode = (v: unknown) => pick(v, fields);
  return {
    encode,
    decode: (rows, old) => {
      const next = { ...object(old) };
      for (const field of fields.split(" ")) delete next[field];
      return { ...next, ...encode(rows) };
    },
  };
}
export function field(name: string, codec: Codec, defaults: Row = {}): Codec {
  return {
    encode: (v) => codec.encode(object(v)[name]),
    decode: (rows, old) => ({
      ...defaults,
      ...object(old),
      [name]: codec.decode(rows, object(old)[name]),
    }),
  };
}

export type Group = {
  read: () => Row;
  write: (rows: Row, all?: Record<string, Snapshot>) => boolean;
  needsRemap?: () => boolean;
};
export function storage(key: string, codec: Codec): Group {
  const load = () => JSON.parse(localStorage.getItem(key) ?? "null") as unknown;
  return {
    read: () => codec.encode(load()),
    write: (rows) => {
      const old = load();
      const next = codec.decode(rows, old);
      if (same(next, old)) return true;
      if (!persistCritical(key, JSON.stringify(next))) return false;
      // The browser normally only notifies other windows. Wake subscribed
      // stores in this window too, without simulating a local UI action.
      const event = { key, newValue: JSON.stringify(next) };
      window.dispatchEvent(
        typeof StorageEvent !== "undefined"
          ? new StorageEvent("storage", event)
          : Object.assign(new Event("storage"), event),
      );
      return true;
    },
  };
}

type Snapshot = { kind: string; rows: Row };
export type Groups = Record<string, Group>;
// The outer key identifies the store, the inner key identifies one record. Only
// local descriptors can choose a storage key. A remote document cannot name one.
export function registerGroups(
  section: ProfileSectionKey,
  groups: (profile: string, remoteKeys: string[]) => Groups | null,
  resolve?: (kind: string, a: unknown, b: unknown, base: unknown) => unknown,
) {
  registerMediaStore<Snapshot>(section, {
    hasContent: (doc) => Object.values(doc.items).some((item) => Object.keys(item.rows).length > 0),
    read(profile) {
      const stores = groups(profile, []);
      if (!stores) return null;
      const items: Record<string, Snapshot> = {};
      for (const [kind, group] of Object.entries(stores)) {
        const rows = group.read();
        items[kind] = { kind, rows };
      }
      return mediaDoc(items);
    },
    merge(base, mine, theirs) {
      const doc = (s: Snapshot) => ({ v: 1 as const, items: object(s.rows) });
      const merged = mergeRecordDocs(base ? doc(base) : null, doc(mine), doc(theirs), (was, a, b) =>
        resolve ? resolve(mine.kind, a, b, was) : b,
      );
      return { kind: mine.kind, rows: merged.items };
    },
    apply(profile, doc) {
      const stores = groups(profile, Object.keys(doc.items));
      if (!stores) return false;
      for (const [kind, group] of Object.entries(stores)) {
        const item = doc.items[kind];
        if (!item && doc.partial) continue;
        if (item && (item.kind !== kind || object(item.rows) !== item.rows)) return false;
        const rows = item?.rows ?? {};
        if ((!same(rows, group.read()) || group.needsRemap?.()) && !group.write(rows, doc.items))
          return false;
      }
      return true;
    },
  });
}
export function scopedKeys(prefix: string, remoteKeys: string[], valid: (key: string) => boolean) {
  const keys = new Set(remoteKeys.filter(valid));
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(prefix)) continue;
    try {
      const suffix = decodeURIComponent(key.slice(prefix.length));
      if (valid(suffix)) keys.add(suffix);
    } catch {
      /* malformed local key */
    }
  }
  return [...keys];
}
