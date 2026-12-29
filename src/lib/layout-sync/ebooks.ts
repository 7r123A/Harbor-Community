import type { EBook } from "@/lib/ebook/api";
import {
  ebookLibrary,
  eBookReadLater,
  favoriteEBooks,
  replaceEBookLists,
} from "@/lib/ebook/library";
import {
  bookmarksKey,
  resumeKey,
  progressKey,
  loadEBookBookmarks,
  loadEBookResume,
  loadEBookProgress,
  type EBookResume,
  type EBookBookmark,
} from "@/lib/ebook/reader-state";
import { persistCritical } from "@/lib/storage-recovery";
import { mergeById } from "@/lib/profile-sync/record-doc";
import { mediaDoc, registerMediaStore, same } from "./media-store";
import { ownsDeviceStores } from "./owner";
import { portableImage } from "./portable-image";

export function publicId(id: unknown): id is string {
  if (typeof id !== "string" || !id || id.length > 1024) return false;
  if (/^https:/i.test(id)) return !!portableImage(id) && !id.includes("#");
  return !/(?:[\\?#@]|:\/\/|file:|^local:|^[a-z]:\/|^\/\/|^\/(?:home|users|storage|sdcard|mnt|var|data)\/|%[a-f0-9]{2})/i.test(
    id,
  );
}

export function identity(id: string) {
  if (typeof id !== "string" || id.length > 235) return;
  const catalog = id.match(/^(anilist|wikidata|openlibrary|googlebooks):([\w.-]+)$/);
  if (catalog) {
    const value = catalog[2];
    if (catalog[1] === "anilist")
      return /^\d+$/.test(value) ? { anilistId: Number(value) } : undefined;
    if (catalog[1] === "googlebooks") return { googleBooksId: value };
    if (catalog[1] === "openlibrary") return { openLibraryId: value };
    return { wikidataId: value };
  }
  const parts = id.match(/^source:([^:]+):(.+)$/);
  if (!parts) return;
  try {
    const providerId = decodeURIComponent(parts[1]);
    const sourceItemId = decodeURIComponent(parts[2]);
    if (!/^[\w:.-]+$/.test(providerId) || !publicId(providerId) || !publicId(sourceItemId)) return;
    return { providerId, sourceItemId };
  } catch {
    return;
  }
}

function portableBook(book: EBook): EBook | undefined {
  const route = identity(book?.id);
  if (!route || typeof book.title !== "string" || !Array.isArray(book.authors)) return;
  return {
    id: book.id,
    source: book.id.split(":")[0] as EBook["source"],
    ...route,
    title: book.title,
    authors: book.authors.filter((a) => typeof a === "string"),
    cover: portableImage(book.cover),
    description: "",
    genres: [],
    year: typeof book.year === "number" ? book.year : undefined,
  };
}

const lists = [ebookLibrary, favoriteEBooks, eBookReadLater];

function readLists() {
  const items: Record<string, EBook> = {};
  lists.forEach((read, i) => {
    for (const book of read()) {
      const clean = portableBook(book);
      if (clean) items[i + ":" + clean.id] = clean;
    }
  });
  return mediaDoc(items);
}

type Reading = { resume?: EBookResume; line?: number; bookmarks: EBookBookmark[] };
function cleanReading(id: string, record: Reading): Reading {
  const bookmarks: EBookBookmark[] = [];
  for (const b of record.bookmarks) {
    if (
      !b ||
      b.bookId !== id ||
      !publicId(b.chapterId) ||
      typeof b.chapterTitle !== "string" ||
      !/^bm[\w-]+$/.test(b.id) ||
      !Number.isSafeInteger(b.line) ||
      !Number.isFinite(b.createdAt)
    )
      continue;
    bookmarks.push({
      id: b.id,
      bookId: id,
      chapterId: b.chapterId,
      chapterTitle: b.chapterTitle,
      line: b.line,
      createdAt: b.createdAt,
      preview: "",
    });
  }
  const r = record.resume;
  if (
    !r ||
    !publicId(r.chapterId) ||
    typeof r.chapterTitle !== "string" ||
    !Number.isFinite(r.updatedAt)
  )
    return { bookmarks };
  const number = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  return {
    bookmarks,
    resume: {
      chapterId: r.chapterId,
      chapterTitle: r.chapterTitle,
      updatedAt: r.updatedAt,
      chapterProgress: number(r.chapterProgress),
      bookProgress: number(r.bookProgress),
      chapterIndex: number(r.chapterIndex),
      totalChapters: number(r.totalChapters),
    },
    line: number(record.line) ?? 0,
  };
}

function readReader(profile: string) {
  const prefixes = [resumeKey(profile, ""), bookmarksKey(profile, "")];
  const items: Record<string, Reading> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    const prefix = prefixes.find((p) => key?.startsWith(p));
    if (!prefix || !key) continue;
    let id: string;
    try {
      id = decodeURIComponent(key.slice(prefix.length));
    } catch {
      continue;
    }
    if (!identity(id) || items[id]) continue;
    const resume = loadEBookResume(profile, id) ?? undefined;
    const value = cleanReading(id, {
      resume,
      bookmarks: loadEBookBookmarks(profile, id),
      line: resume ? loadEBookProgress(profile, id, resume.chapterId + ":harbor") : 0,
    });
    if (value.resume || value.bookmarks.length) items[id] = value;
  }
  return mediaDoc(items);
}

export function registerEBooks() {
  registerMediaStore<EBook>("ebooks", {
    read: (profile) => (ownsDeviceStores(profile) ? readLists() : null),
    apply: (_profile, doc) => {
      const next = lists.map((read, i) => {
        const local = read();
        const kept = local.filter(
          (b) => doc.partial || !portableBook(b) || doc.items[i + ":" + b.id],
        );
        const seen = new Set(kept.map((b) => b.id));
        for (const [key, book] of Object.entries(doc.items)) {
          if (!book || key !== i + ":" + book.id || seen.has(book.id)) continue;
          const safe = portableBook(book);
          if (safe) kept.push(safe);
        }
        return kept;
      });
      if (
        !same(
          next,
          lists.map((read) => read()),
        )
      )
        replaceEBookLists(next[0], next[1], next[2]);
      return true;
    },
  });
  registerMediaStore<Reading>("ebookreader", {
    read: readReader,
    merge: (base, a, b) => ({
      ...((a.resume?.updatedAt ?? 0) > (b.resume?.updatedAt ?? 0) ? a : b),
      bookmarks: mergeById(base?.bookmarks, b.bookmarks, a.bookmarks, (x) => x.id),
    }),
    apply: (profile, doc) => {
      const local = readReader(profile).items;
      for (const id of new Set([...Object.keys(local), ...Object.keys(doc.items)])) {
        if (!identity(id) || (!doc.items[id] && doc.partial) || same(local[id], doc.items[id]))
          continue;
        const record = doc.items[id] ?? { bookmarks: [] };
        if (!Array.isArray(record.bookmarks)) return false;
        const { resume, line, bookmarks } = cleanReading(id, record);
        const old = loadEBookBookmarks(profile, id);
        const merged = bookmarks.map((b) => old.find((x) => x.id === b.id) ?? b);
        merged.push(...old.filter((b) => !publicId(b.chapterId)));
        if (!persistCritical(bookmarksKey(profile, id), JSON.stringify(merged))) return false;
        if (resume && !same(local[id]?.resume, resume)) {
          if (!persistCritical(resumeKey(profile, id), JSON.stringify(resume))) return false;
        }
        if (
          resume &&
          !persistCritical(
            progressKey(profile, id, resume.chapterId + ":harbor"),
            String(line ?? 0),
          )
        )
          return false;
        window.dispatchEvent(new CustomEvent("harbor:ebook-resume", { detail: id }));
      }
      return true;
    },
  });
}
