import { notebookKey, parseNotebook } from "@/lib/games/game-notes";
import { parseLibraryArtwork } from "@/lib/games/igdb-artwork";
import { prepareCovers, localPreview } from "./game-covers";
import {
  isCoverPreview,
  libraryPreferenceKey,
  parseLibraryPreferences,
} from "@/lib/games/library-preferences";
import {
  collectionGame,
  parsePersonalCollections,
  personalCollectionsKey,
} from "@/lib/games/personal-collections";
import { mergeById } from "@/lib/profile-sync/record-doc";
import { portableImage } from "./portable-image";
import {
  array,
  dictionary,
  field,
  id,
  ids,
  list,
  object,
  overlay,
  pick,
  registerGroups,
  scopedKeys,
  storage,
  type Codec,
  type Group,
} from "./storage-groups";

function gameKey(k: unknown): k is string {
  return (
    id(k) && /^(?:steam|igdb|battlenet|ea|ubisoft|epic|gog|riot|rockstar|rsi|bsg|itch):/.test(k)
  );
}
function game(v: unknown) {
  const item = object(v);
  if (item.local || !gameKey(item.id) || typeof item.name !== "string") return;
  const portable = {
    ...pick(item, "id steamId igdbId catalogSteamId name releaseTimestamp comingSoon adultContent"),
    capsule: portableImage(item.capsule) ?? "",
    portrait: portableImage(item.portrait),
    platforms: ids(item.platforms),
  };
  if (collectionGame(portable)?.id === item.id) return portable;
}
const collections = list(
  (v) => {
    const r = object(v);
    return {
      ...pick(r, "id name description pinned createdAt updatedAt"),
      gameIds: array(r.gameIds).filter(gameKey),
      ...(r.rules
        ? { rules: pick(r.rules, "query source availability visibility playtime playStatus") }
        : {}),
    };
  },
  undefined,
  (v, old) => ({
    ...object(v),
    gameIds: [
      ...array(object(v).gameIds),
      ...array(object(old).gameIds).filter((k) => !gameKey(k)),
    ],
  }),
);
const games = dictionary(game, overlay, gameKey);
const incoming = dictionary(
  (v) => {
    const r = object(v);
    const artwork =
      r.artwork && id(object(r.artwork).binding) ? parseLibraryArtwork(r.artwork) : undefined;
    return {
      ...pick(v, "pinned hidden playStatus title"),
      artwork,
      cover: isCoverPreview(r.cover) ? r.cover : null,
    };
  },
  (v, old) => {
    const next = { cover: null, ...object(old) };
    for (const field of ["title", "playStatus", "artwork"]) Reflect.deleteProperty(next, field);
    const cover = object(v).cover;
    return {
      ...next,
      ...object(v),
      cover:
        next.cover && (!localPreview(next.cover) || localPreview(next.cover) === cover)
          ? next.cover
          : cover,
    };
  },
  gameKey,
);

const prefs: Codec = {
  encode(v) {
    const rows = incoming.encode(v);
    for (const [key, value] of Object.entries(rows))
      object(value).cover = localPreview(object(object(v)[key]).cover) ?? null;
    return rows;
  },
  decode: incoming.decode,
};
function validated(codec: Codec, parse: (raw: string) => unknown): Codec {
  return {
    encode: codec.encode,
    decode(rows, old) {
      const next = codec.decode(rows, old);
      parse(JSON.stringify(next));
      return next;
    },
  };
}
const notes = list((v) => pick(v, "id title body"), undefined, overlay);
const notebook = validated(
  {
    encode: (v) => notes.encode(object(v).notes),
    decode: (rows, old) => ({
      version: 1,
      revision: (Number(object(old).revision) || 0) + 1,
      notes: notes.decode(rows, object(old).notes),
    }),
  },
  parseNotebook,
);

function library(profile: string) {
  const covers = prepareCovers(profile, gameKey);
  if (!covers) return null;
  const key = personalCollectionsKey(profile);
  // A collection can only be read with its game summaries. Persist both
  // halves together, preserving local ROM references on the owning device.
  const read = () => object(JSON.parse(localStorage.getItem(key) ?? "null"));
  function part(name: "games" | "collections", codec: Codec): Group {
    return {
      read: () => codec.encode(read()[name]),
      write: (_rows, all) => {
        const current = read();
        const next = {
          version: 1,
          games: games.decode(all?.games?.rows ?? {}, current.games),
          collections: collections.decode(all?.collections?.rows ?? {}, current.collections),
        };
        parsePersonalCollections(JSON.stringify(next));
        return storage(key, { encode: () => ({}), decode: () => next }).write({});
      },
    };
  }
  return {
    saved: storage("harbor.games.saved.v1:" + profile, list(game, undefined, overlay)),
    games: part("games", games),
    collections: part("collections", collections),
    covers,
    preferences: storage(
      libraryPreferenceKey(profile),
      validated(field("entries", prefs, { version: 1 }), parseLibraryPreferences),
    ),
  };
}
export function registerGames() {
  registerGroups("gameprefs", library, (kind, a, b, was) => {
    if (kind !== "collections") return b;
    const local = object(a),
      remote = object(b);
    const [newer, older] =
      Number(local.updatedAt) > Number(remote.updatedAt) ? [local, remote] : [remote, local];
    return {
      ...newer,
      gameIds: mergeById(
        ids(object(was).gameIds),
        ids(newer.gameIds),
        ids(older.gameIds),
        (k) => k,
      ),
    };
  });
  registerGroups("gamenotes", (profile, remote) => {
    const prefix = "harbor.games.notes.v1:" + encodeURIComponent(profile) + ":";
    return Object.fromEntries(
      scopedKeys(prefix, remote, gameKey).map((key) => [
        key,
        storage(notebookKey(profile, key), notebook),
      ]),
    );
  });
}
