import { ACCOUNT_SECTIONS, PROFILE_SECTIONS, type SectionKey } from "./types";

const KB = 1024;
const DEFAULT_LIMIT = 96 * KB;
export const RECORD_LIMIT = 4 * 1024 * KB;

const SECTION_LIMIT: Partial<Record<SectionKey, number>> = {
  settings: 32 * KB,
  theme: 8 * KB,
  playerlayout: 16 * KB,
  lists: RECORD_LIMIT,
  collections: RECORD_LIMIT,
  mangalists: RECORD_LIMIT,
  mangafav: RECORD_LIMIT,
  ebooks: RECORD_LIMIT,
  ebookreader: RECORD_LIMIT,
  ebookextensions: RECORD_LIMIT,
  music: RECORD_LIMIT,
  musicprefs: RECORD_LIMIT,
  videolists: RECORD_LIMIT,
  watchstate: RECORD_LIMIT,
  watchqueue: RECORD_LIMIT,
  discovery: RECORD_LIMIT,
  reminders: RECORD_LIMIT,
  livetv: RECORD_LIMIT,
  gameprefs: RECORD_LIMIT,
  gamenotes: RECORD_LIMIT,
  readerprefs: RECORD_LIMIT,
  annotations: RECORD_LIMIT,
  presets: RECORD_LIMIT,
  manga: RECORD_LIMIT,
};

export const MAX_WRITES_PER_PUSH = 16;
export const MAX_PUSH_BYTES = RECORD_LIMIT;

export function sectionLimit(section: SectionKey): number {
  return SECTION_LIMIT[section] ?? DEFAULT_LIMIT;
}

export function byteLength(serialized: string): number {
  if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(serialized).length;
  let bytes = 0;
  for (const char of serialized) bytes += char.codePointAt(0)! > 0xffff ? 4 : 3;
  return bytes;
}

export function isKnownSection(section: string): boolean {
  return (
    (PROFILE_SECTIONS as readonly string[]).includes(section) ||
    (ACCOUNT_SECTIONS as readonly string[]).includes(section)
  );
}
