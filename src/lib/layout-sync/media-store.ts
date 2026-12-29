import {
  mergeRecordDocs,
  parseRecordDoc,
  type RecordDoc,
  type MergeItem,
} from "@/lib/profile-sync/record-doc";
import { registerSection } from "@/lib/profile-sync/sections";
import { requestSyncPull } from "@/lib/profile-sync/scheduler";
import { syncAccountId } from "@/lib/profile-sync/engine";
import { syncEnabled } from "@/lib/profile-sync/preference";
import type { ProfileSectionKey } from "@/lib/profile-sync/types";

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function mediaDoc<T>(items: Record<string, T>): RecordDoc<T> {
  const doc = {
    v: 1 as const,
    items: Object.fromEntries(Object.entries(items).sort(([a], [b]) => (a < b ? -1 : 1))),
  };
  return doc;
}

type Store<T> = {
  read: (profile: string) => RecordDoc<T> | null;
  merge?: MergeItem<T>;
  hasContent?: (doc: RecordDoc<T>) => boolean;
  apply: (profile: string, doc: RecordDoc<T>, current: () => boolean) => boolean | Promise<void>;
};

// The engine only accepts synchronous writes. While a native or IndexedDB write
// runs, withhold the revision and block uploads. Confirm the result on a fresh pull.
export function registerMediaStore<T>(key: ProfileSectionKey, store: Store<T>) {
  let writing: Promise<void> | undefined;
  const failed = new Set<string>();
  registerSection(key, {
    read: (profile) => (writing ? null : store.read(profile)),
    hasContent: (value) => {
      const doc = parseRecordDoc<T>(value);
      return !!doc && (store.hasContent?.(doc) ?? Object.keys(doc.items).length > 0);
    },
    canPush: (profile) => !writing && !failed.has(profile),
    merge: (local, incoming, base) => {
      const remote = parseRecordDoc<T>(incoming);
      if (!remote || writing) return null;
      const mine = parseRecordDoc<T>(local);
      return mine
        ? mergeRecordDocs(
            parseRecordDoc<T>(base),
            mine,
            remote,
            store.merge ?? ((_base, _mine, theirs) => theirs),
          )
        : null;
    },
    write: (profile, value) => {
      if (writing) return false;
      const doc = parseRecordDoc<T>(value);
      const before = store.read(profile);
      if (!doc || !before) return false;
      const account = syncAccountId();
      const result = store.apply(profile, doc, () => syncEnabled() && syncAccountId() === account);
      if (typeof result === "boolean") {
        if (result) failed.delete(profile);
        else failed.add(profile);
        return result;
      }
      writing = result.then(
        () => {
          writing = undefined;
          // An unsupported record or a name collision may leave the store unchanged.
          // Don't schedule an endless cycle of full pulls in that case.
          failed.add(profile);
          if (!same(before, store.read(profile))) window.setTimeout(requestSyncPull, 0);
        },
        () => {
          writing = undefined;
          failed.add(profile);
        },
      );
      return false;
    },
  });
  return () => writing ?? Promise.resolve();
}
