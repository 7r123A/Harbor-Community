import {
  getArtistBlocks,
  replaceArtistBlocks,
  hydrateArtistBlockStore,
  type MusicArtistBlock,
} from "@/lib/music/artist-blocks";
import {
  hydrateLikedArtistStore,
  getLikedArtists,
  replaceLikedArtists,
  type LikedArtist,
} from "@/lib/music/liked-artists";
import {
  loadPinnedSources,
  pinnedSources,
  replacePinnedSources,
  type PinnedSource,
} from "@/lib/music/pinned-sources";
import { readMusicPreference, writeMusicPreference } from "@/lib/music/preferences";
import { mediaDoc, registerMediaStore, same } from "./media-store";
import { ownsDeviceStores } from "./owner";
import { portableImage } from "./portable-image";

const preference = "harbor.music.preferred-source.v1";
const sources = ["youtube", "spotify", "soundcloud"];
export function publicMusicId(id: unknown): id is string {
  return (
    typeof id === "string" &&
    /^[\w.-][\w:.-]{0,180}$/.test(id) &&
    !/^(?:local|file|radio|plex|subsonic|jellyfin):/i.test(id)
  );
}
export function publicConnector(id: unknown): id is string {
  return typeof id === "string" && (id === "catalog" || sources.includes(id));
}
type Preference =
  | { block: MusicArtistBlock }
  | { source: string }
  | { pin: PinnedSource }
  | { artist: LikedArtist };

function clean(key: string, item: Preference): Preference | undefined {
  if (!item || typeof item !== "object" || key.length > 250) return;
  if (key === "source" && "source" in item && sources.includes(item.source))
    return { source: item.source };
  if (
    key.startsWith("pin:") &&
    "pin" in item &&
    publicConnector(item.pin?.connectorId) &&
    publicMusicId(item.pin.id)
  )
    return { pin: { connectorId: item.pin.connectorId, id: item.pin.id } };
  if ("block" in item) {
    const a = item.block;
    if (
      a &&
      key === "block:" + a.key &&
      publicMusicId(a.key) &&
      typeof a.name === "string" &&
      typeof a.match === "string" &&
      (a.play === true || a.show === true)
    )
      return {
        block: {
          key: a.key,
          name: a.name,
          match: a.match,
          play: a.play === true,
          show: a.show === true,
        },
      };
    return;
  }
  if ("artist" in item) {
    const a = item.artist;
    if (
      a &&
      key === "artist:" + a.key &&
      publicConnector(a.connectorId) &&
      publicMusicId(a.id) &&
      publicMusicId(a.key) &&
      typeof a.name === "string"
    )
      return {
        artist: {
          key: a.key,
          id: a.id,
          connectorId: a.connectorId,
          name: a.name,
          artwork: portableImage(a.artwork),
        },
      };
  }
  return;
}

function read() {
  const items: Record<string, Preference> = {};
  function add(key: string, row: Preference) {
    const entry = clean(key, row);
    if (entry) items[key] = entry;
  }
  add("source", { source: readMusicPreference(preference) ?? "" });
  for (const [id, pin] of pinnedSources()) add("pin:" + id, { pin });
  for (const block of getArtistBlocks()) add("block:" + block.key, { block });
  for (const artist of getLikedArtists()) add("artist:" + artist.key, { artist });
  return mediaDoc(items);
}

export async function prepareMusicPreferences() {
  await Promise.all([loadPinnedSources(), hydrateLikedArtistStore(), hydrateArtistBlockStore()]);
  registerMediaStore<Preference>("musicprefs", {
    read: (profile) => (ownsDeviceStores(profile) ? read() : null),
    apply: (_profile, doc) => {
      const local = read().items;
      const pins = pinnedSources();
      const blocks = new Map(getArtistBlocks().map((b) => [b.key, b]));
      const artists = new Map(getLikedArtists().map((a) => [a.key, a]));
      for (const key of new Set([...Object.keys(local), ...Object.keys(doc.items)])) {
        const entry = clean(key, doc.items[key]);
        if (same(local[key], entry) || (!entry && (doc.partial || doc.items[key]))) continue;
        if (!entry) {
          if (key.startsWith("pin:")) pins.delete(key.slice(4));
          else if (key.startsWith("block:")) blocks.delete(key.slice(6));
          else if (key.startsWith("artist:")) artists.delete(key.slice(7));
          else if (key === "source") writeMusicPreference(preference, "");
        } else if ("pin" in entry) {
          if (!pins.has(key.slice(4)) || local[key]) pins.set(key.slice(4), entry.pin);
        } else if ("block" in entry) blocks.set(entry.block.key, entry.block);
        else if ("artist" in entry) artists.set(entry.artist.key, entry.artist);
        else if (local[key] || !readMusicPreference(preference))
          writeMusicPreference(preference, entry.source);
      }
      if (!same([...blocks.values()], getArtistBlocks())) replaceArtistBlocks([...blocks.values()]);
      if (!same([...pins], [...pinnedSources()])) replacePinnedSources(pins);
      if (!same([...artists.values()], getLikedArtists()))
        replaceLikedArtists([...artists.values()]);
      return true;
    },
  });
}
