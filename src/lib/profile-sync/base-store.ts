import {
  SYNC_BASE_KEYS_PREFIX,
  getAllSecrets,
  getSecret,
  setSecret,
  subscribeSecretsSettled,
} from "@/lib/secret-store";
import { joinDocKeys, splitDocKeys } from "@/lib/settings-sync/synced-keys";
import { setItemWithRecovery } from "@/lib/storage-recovery";
import { deflateSync, inflateSync, strFromU8, strToU8 } from "fflate";
import { BASE_PREFIX, removeKey, syncKeys } from "./keys";
import { RECORD_LIMIT } from "./limits";

// A second uncompressed copy of a library can exhaust the webview quota.
// Only compress the local merge base, after credentials have been removed.
function pack(doc: unknown) {
  const json = JSON.stringify(doc);
  if (json.length < 64 * 1024) return json;
  try {
    const bytes = strToU8(json);
    if (bytes.length > RECORD_LIMIT) return json;
    const compressed = deflateSync(bytes, { level: 1 });
    if ((compressed.length * 4) / 3 >= json.length) return json;
    let binary = "";
    for (let i = 0; i < compressed.length; i += 8192)
      binary += String.fromCharCode(...compressed.subarray(i, i + 8192));
    return "deflate:" + bytes.length + ":" + btoa(binary);
  } catch {
    return json;
  }
}
function unpack(key: string): unknown {
  try {
    const raw = localStorage.getItem(BASE_PREFIX + key);
    if (!raw) return null;
    if (!raw.startsWith("deflate:")) return JSON.parse(raw);
    const end = raw.indexOf(":", 8);
    const length = Number(raw.slice(8, end));
    if (!Number.isSafeInteger(length) || length < 1 || length > RECORD_LIMIT) return null;
    const bytes = Uint8Array.from(atob(raw.slice(end + 1)), (c) => c.charCodeAt(0));
    const decoded = inflateSync(bytes, { out: new Uint8Array(length) });
    return decoded.length === length ? JSON.parse(strFromU8(decoded)) : null;
  } catch {
    return null;
  }
}

const secretKey = (key: string) => `${SYNC_BASE_KEYS_PREFIX}.${key}`;

function readKeys(key: string): Record<string, string> {
  try {
    return (JSON.parse(getSecret(secretKey(key)) ?? "null") as never) ?? {};
  } catch {
    return {};
  }
}

/** The value this device and the account last agreed on, which is what a three-way merge needs. */
export function readBase(key: string): unknown {
  const doc = unpack(key);
  return doc ? joinDocKeys(doc, readKeys(key)) : null;
}

/**
 * Without room for it the base is dropped: merging without one only ever adds. API keys in it go
 * to the secret store, like the settings they belong to.
 */
export function saveBase(key: string, value: unknown): void {
  const { doc, keys } = splitDocKeys(value);
  const saved = setItemWithRecovery(BASE_PREFIX + key, pack(doc));
  if (!saved) removeKey(BASE_PREFIX + key);
  setSecret(secretKey(key), saved && Object.keys(keys).length > 0 ? JSON.stringify(keys) : null);
}

/** Those of one profile. Also a key whose base is gone, and one that is only read from the file later. */
export function clearBasesOf(syncId: string): void {
  const theirs = `${syncId}:`;
  clearBases(theirs);
  subscribeSecretsSettled(() => {
    for (const name of Object.keys(getAllSecrets()))
      if (name.startsWith(secretKey(theirs))) setSecret(name, null);
  });
}

export function clearBases(startingWith = ""): void {
  for (const stored of syncKeys()) {
    if (!stored.startsWith(BASE_PREFIX + startingWith)) continue;
    setSecret(secretKey(stored.slice(BASE_PREFIX.length)), null);
    removeKey(stored);
  }
}
