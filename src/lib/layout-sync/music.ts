import { activeProfileId, activeScopedProfileId } from "@/lib/active-profile-id";
import {
  getPinnedMusicPlaylists,
  hydratePinnedMusicPlaylists,
  replacePinnedPlaylists,
  type MusicPinnedPlaylist,
} from "@/lib/music/pinned-playlists";
import { isMusicRecentHidden, hideMusicRecent } from "@/lib/music/hidden-recents";
import type { MusicTrack, MusicPlaylist } from "@/lib/music/types";
import {
  inMusicLibrary,
  musicLibraryName,
  subscribeMusicLibraryWrites,
} from "@/lib/music/whose-library";
import { readJson } from "@/lib/profile-sync/keys";
import { mergeById } from "@/lib/profile-sync/record-doc";
import { requestSyncPull } from "@/lib/profile-sync/scheduler";
import { setItemOrThrow } from "@/lib/storage-recovery";
import { mediaDoc, registerMediaStore, same } from "./media-store";
import { publicConnector, publicMusicId } from "./music-preferences";
import { portableImage } from "./portable-image";

type Playlist = { name: string; tracks: MusicTrack[] };
type Row =
  | { like: MusicTrack }
  | Playlist
  | { history: MusicTrack[] }
  | { pin: MusicPinnedPlaylist };
type Snapshot = {
  profile: string;
  likes: MusicTrack[];
  recents: MusicTrack[];
  lists: MusicPlaylist[];
  ids: Record<string, string>;
};

function track(t: MusicTrack): MusicTrack | undefined {
  if (
    !t ||
    !publicConnector(t.connectorId) ||
    !publicMusicId(t.id) ||
    typeof t.title !== "string" ||
    typeof t.artist !== "string"
  )
    return;
  return {
    id: t.id,
    connectorId: t.connectorId,
    sourceId: publicMusicId(t.sourceId) ? t.sourceId : undefined,
    title: t.title,
    artist: t.artist,
    album: typeof t.album === "string" ? t.album : undefined,
    artwork: portableImage(t.artwork) ?? "",
    durationSeconds:
      Number.isSafeInteger(t.durationSeconds) && t.durationSeconds > 0 ? t.durationSeconds : 0,
    durationLabel: typeof t.durationLabel === "string" ? t.durationLabel : "",
    explicit: t.explicit === true,
    mediaKind: t.mediaKind === "video" ? "video" : "audio",
  };
}

function portableTracks(tracks: MusicTrack[]) {
  return tracks.map(track).filter((t): t is MusicTrack => !!t);
}

function mapping(profile: string) {
  return "harbor.music.playlist-sync.v1." + profile;
}

function cleanPin(pin: MusicPinnedPlaylist) {
  if (
    !pin ||
    !publicMusicId(pin.id) ||
    typeof pin.name !== "string" ||
    !Array.isArray(pin.artwork) ||
    !Number.isFinite(pin.at)
  )
    return;
  return {
    id: pin.id,
    name: pin.name,
    artwork: pin.artwork
      .map(portableImage)
      .filter((v): v is string => !!v)
      .slice(0, 4),
    spotify: pin.spotify === true,
    at: pin.at,
  };
}
function snapshot(data: Snapshot) {
  const items: Record<string, Row> = {};
  for (const like of portableTracks(data.likes)) items["like:" + like.id] = { like };
  for (const p of data.lists) {
    if (p.source) continue;
    const tracks = portableTracks(p.tracks);
    if (!tracks.length && p.tracks.length) continue;
    items["list:" + (data.ids[p.id] ?? p.id)] = { name: p.name, tracks };
  }
  return items;
}

function currentDoc(data: Snapshot, library: Record<string, Row>) {
  const rows: Record<string, Row> = { ...library };
  for (const local of getPinnedMusicPlaylists()) {
    const pin = cleanPin({ ...local, id: data.ids[local.id] ?? local.id });
    if (pin) rows["pin:" + pin.id] = { pin };
  }
  rows.history = {
    history: portableTracks(data.recents).filter((t) => !isMusicRecentHidden(t.id)),
  };
  return mediaDoc(rows);
}

function merge(base: Row | undefined, mine: Row, theirs: Row): Row {
  if ("history" in mine && "history" in theirs) {
    const was = base && "history" in base ? base.history : undefined;
    return { history: mergeById(was, theirs.history, mine.history, (t) => t.id).slice(0, 50) };
  }
  if (!("tracks" in mine) || !("tracks" in theirs)) return theirs;
  const old = base && "tracks" in base ? base : undefined;
  const localOrder =
    old &&
    same(
      old.tracks.map((t) => t.id),
      theirs.tracks.map((t) => t.id),
    );
  return {
    name: old?.name === theirs.name ? mine.name : theirs.name,
    tracks: mergeById(
      old?.tracks,
      localOrder ? mine.tracks : theirs.tracks,
      localOrder ? theirs.tracks : mine.tracks,
      (t) => t.id,
    ),
  };
}

type Call = typeof inMusicLibrary;

async function reconcile(data: Snapshot, key: string, row: Row | undefined, call: Call) {
  if (key === "history") {
    if (!row || !("history" in row) || !Array.isArray(row.history)) return;
    const desired = portableTracks(row.history)
      .filter((t) => !isMusicRecentHidden(t.id))
      .slice(0, 50);
    const existing = portableTracks(data.recents).filter((t) => !isMusicRecentHidden(t.id));
    if (desired.length < 50) {
      for (const t of existing) if (!desired.some((d) => d.id === t.id)) hideMusicRecent(t.id);
    }
    // SQLite moves each addition to the front. Replay only the changed prefix.
    const order = existing.filter((t) => !isMusicRecentHidden(t.id)).map((t) => t.id);
    let prefix = 0;
    while (prefix < desired.length && !desired.slice(prefix).every((t, i) => t.id === order[i]))
      prefix++;
    for (const song of desired.slice(0, prefix).reverse())
      await call("music_add_recent", { track: song });
    return;
  }
  if (key.startsWith("pin:")) {
    const id = key.slice(4);
    const localId = Object.keys(data.ids).find((k) => data.ids[k] === id) ?? id;
    const pin = row && "pin" in row ? cleanPin(row.pin) : undefined;
    if (row && pin?.id !== id) return;
    const next = getPinnedMusicPlaylists().filter((p) => p.id !== localId && p.id !== id);
    if (pin) next.push({ ...pin, id: localId });
    replacePinnedPlaylists(next.sort((a, b) => b.at - a.at));
    return;
  }
  if (key.startsWith("like:")) {
    const id = key.slice(5);
    const local = data.likes.find((t) => t.id === id);
    const song = row && "like" in row ? track(row.like) : undefined;
    if (row && (!song || song.id !== id)) return;
    if (!!local !== !!song) await call("music_set_liked", { track: song ?? local, liked: !!song });
    return;
  }
  if (!/^list:[\w-]{1,100}$/.test(key)) return;
  const id = key.slice(5);
  let list = data.lists.find((p) => (data.ids[p.id] ?? p.id) === id);
  if (list?.source) return;
  if (!row) {
    if (list && list.tracks.every((t) => !!track(t))) {
      await call("music_delete_playlist", { playlistId: list.id });
      delete data.ids[list.id];
      setItemOrThrow(mapping(data.profile), JSON.stringify(data.ids));
    } else if (list) {
      // A mixed playlist still owns local files on this device.
      for (const song of portableTracks(list.tracks))
        await call("music_remove_from_playlist", { playlistId: list.id, trackId: song.id });
    }
    return;
  }
  if (
    !("tracks" in row) ||
    !Array.isArray(row.tracks) ||
    typeof row.name !== "string" ||
    !row.name.trim() ||
    row.name.length > 100
  )
    return;
  const tracks = portableTracks(row.tracks);
  if (
    tracks.length !== row.tracks.length ||
    new Set(tracks.map((t) => t.id)).size !== tracks.length
  )
    return;
  let name = row.name.trim();
  for (
    let n = 2;
    data.lists.some((p) => p.id !== list?.id && p.name.toLowerCase() === name.toLowerCase());
    n++
  ) {
    name = row.name.slice(0, 90) + " (" + n + ")";
  }
  if (!list) {
    list = await call<MusicPlaylist>("music_create_playlist", { name });
    data.ids[list.id] = id;
    setItemOrThrow(mapping(data.profile), JSON.stringify(data.ids));
    data.lists.push(list);
  }
  const playlistId = list.id;
  if (list.name !== name) await call("music_rename_playlist", { playlistId, name });
  const desired = new Set(tracks.map((t) => t.id));
  const existing = new Set(list.tracks.map((t) => t.id));
  const additions = tracks.filter((t) => !existing.has(t.id));
  if (additions.length)
    list = await call<MusicPlaylist>("music_add_tracks_to_playlist", {
      playlistId,
      tracks: additions,
    });
  for (const t of list.tracks) {
    if (track(t) && !desired.has(t.id))
      list = await call<MusicPlaylist>("music_remove_from_playlist", { playlistId, trackId: t.id });
  }
  // Leave device-only tracks in the playlist and preserve their relative order.
  const slots = list.tracks.flatMap((t, i) => (track(t) ? [i] : []));
  for (const [index, song] of tracks.entries()) {
    const slot: MusicTrack | undefined = list.tracks[slots[index]];
    if (!slot || slot.id === song.id) continue;
    list = await call<MusicPlaylist>("music_reorder_playlist", {
      playlistId,
      trackId: song.id,
      toIndex: slots[index],
    });
  }
}

export function registerMusicLibrary(
  call: Call = inMusicLibrary,
  onLikes?: (profile: string, likes: MusicTrack[], recents: MusicTrack[]) => void,
) {
  let data: Snapshot | undefined;
  let cached: ReturnType<typeof snapshot> | undefined;
  let epoch = 0;
  let applying = false;
  async function refresh(opening = false) {
    const profile = activeProfileId();
    const whose = musicLibraryName();
    const version = ++epoch;
    data = undefined;
    cached = undefined;
    if (profile !== activeScopedProfileId()) return;
    const [likes, lists, recents] = await Promise.all([
      call<MusicTrack[]>("music_get_liked", {}, whose),
      call<MusicPlaylist[]>("music_list_playlists", {}, whose),
      call<MusicTrack[]>("music_get_recents", {}, whose),
      hydratePinnedMusicPlaylists(),
    ]);
    if (epoch !== version || profile !== activeProfileId() || whose !== musicLibraryName()) return;
    data = { profile, likes, lists, recents, ids: readJson(mapping(profile), {}) };
    if (opening) requestSyncPull();
  }
  const settled = registerMediaStore<Row>("music", {
    read: (profile) =>
      data?.profile === profile &&
      profile === activeProfileId() &&
      profile === activeScopedProfileId()
        ? currentDoc(data, (cached ??= snapshot(data)))
        : null,
    hasContent: (doc) =>
      Object.values(doc.items).some((row) => !("history" in row) || row.history.length > 0),
    merge,
    apply: (profile, doc, current) => {
      const local = data;
      if (!local || local.profile !== profile) return false;
      const before = currentDoc(local, snapshot(local));
      const keys = [...new Set([...Object.keys(doc.items), ...Object.keys(before.items)])].filter(
        (key) => {
          const a = before.items[key],
            b = doc.items[key];
          if (!b && doc.partial) return false;
          if (a && b) {
            if (same(a, b)) return false;
            if ("like" in a && "like" in b) return false;
            if (
              "tracks" in a &&
              "tracks" in b &&
              a.name === b.name &&
              same(
                a.tracks.map((t) => t.id),
                b.tracks.map((t) => t.id),
              )
            )
              return false;
          }
          return true;
        },
      );
      if (!keys.length) return true;
      const whose = musicLibraryName();
      const safe: Call = (command, args) => {
        if (
          !current() ||
          profile !== activeProfileId() ||
          whose !== musicLibraryName() ||
          data !== local
        )
          throw new Error("Music library changed");
        return call(command, args, whose);
      };
      return (async () => {
        applying = true;
        try {
          // A pinned playlist must resolve to the id allocated by this device.
          for (const key of keys.sort(
            (a, b) => Number(a.startsWith("pin:")) - Number(b.startsWith("pin:")),
          )) {
            if (!current() || data !== local || whose !== musicLibraryName()) return;
            await reconcile(local, key, doc.items[key], safe);
          }
        } finally {
          applying = false;
          await refresh();
          const updated = data;
          if (updated?.profile === profile) onLikes?.(profile, updated.likes, updated.recents);
          window.dispatchEvent(new Event("harbor:music-library-changed"));
        }
      })();
    },
  });
  const stop = subscribeMusicLibraryWrites((opening) => {
    if (!applying || opening) void refresh(opening).catch(() => {});
  });
  return { refresh, settled, stop };
}
