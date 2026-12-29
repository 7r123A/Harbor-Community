import { annotationsKey } from "@/lib/ebook/reader-state";
import { normalizeMusicAudio } from "@/lib/music/audio-settings";
import { getStore, replaceDiscoverEvents } from "@/lib/discover/store";
import type { DiscoverEvent } from "@/lib/discover/types";
import { readJson } from "@/lib/profile-sync/keys";
import { hashStr } from "@/lib/feed/daily-rows-types";
import { identity, publicId } from "./ebooks";
import { ownsDeviceStores } from "./owner";
import { portableImage } from "./portable-image";
import { portableSourceUrl } from "./portable-source";
import {
  array,
  dictionary,
  field,
  id,
  ids,
  list,
  object,
  pick,
  registerGroups,
  scopedKeys,
  settings,
  storage,
  strings,
  type Codec,
} from "./storage-groups";
import { registerVideo } from "./video";
import { registerGames } from "./games";

const annotations = list((v) => {
  const r = object(v);
  if (!publicId(r.chapterId) || typeof r.text !== "string" || !Array.isArray(r.ranges)) return;
  return {
    ...pick(
      r,
      "id chapterId chapterLabel volumeLabel text color density title body reference createdAt",
    ),
    tags: array(r.tags).filter((t) => typeof t === "string"),
    ranges: r.ranges.map((x) => pick(x, "line start end")),
  };
});
const trackStatus = dictionary(
  (v) => {
    const r = object(v);
    if (
      !["PLANNING", "CURRENT", "COMPLETED", "PAUSED", "DROPPED", "REPEATING"].includes(
        String(r.status),
      )
    )
      return;
    return pick(v, "status progress progressVolumes");
  },
  (v, old) => (object(old).sync === "pending" ? old : { ...object(v), sync: "local" }),
  (k) => !!identity(k),
);

function registerReaders() {
  registerGroups("annotations", (p, keys) =>
    Object.fromEntries(
      scopedKeys(annotationsKey(p, ""), keys, (k) => !!identity(k)).map((book) => [
        book,
        storage(annotationsKey(p, book), annotations),
      ]),
    ),
  );
  registerGroups("readerprefs", (p) =>
    ownsDeviceStores(p)
      ? {
          ebooks: storage(
            "harbor.ebook.reader.v1",
            settings(
              "mode pdfContinuous doubleGap direction fontSize lineHeight width background brightness focusMode mouseLineTrack lineTrackColor pageTurnSound font",
            ),
          ),
          manga: storage(
            "harbor.manga.reader.v1",
            settings(
              "mode fit bg zoom rtl autoNextChapter navPos doubleGap smartSpreads singleCover flipSound focusMode cropBorders hideChapterEndHint enablePageDownload",
            ),
          ),
          order: storage(
            "harbor.manga.suwayomi-source-order.v1",
            dictionary(ids, undefined, (k) => k.length <= 250 && portableSourceUrl(k)),
          ),
          tracking: storage("harbor.ebook.tracking.v1", trackStatus),
        }
      : null,
  );
}

const events = list(
  (v) => {
    const r = object(v);
    if (
      !id(r.id) ||
      !Number.isFinite(r.ts) ||
      !["open", "dwell", "play", "watchlist", "watched", "vote_up", "vote_down"].includes(
        String(r.kind),
      )
    )
      return;
    const m = object(r.meta);
    const numeric = (key: string) => array(m[key]).filter(Number.isSafeInteger);
    return {
      ...pick(v, "id kind ts"),
      ...(r.meta
        ? {
            meta: {
              ...pick(m, "language decade"),
              cast: numeric("cast"),
              creators: numeric("creators"),
              directors: numeric("directors"),
              keywords: numeric("keywords"),
              genres: array(m.genres).filter((g) => typeof g === "string"),
            },
          }
        : {}),
    };
  },
  (v) => {
    const r = object(v);
    return [r.id, r.kind, r.ts].join("|");
  },
);

function registerDiscovery() {
  registerGroups(
    "discovery",
    (p) =>
      ownsDeviceStores(p)
        ? {
            saved: storage(
              "harbor.feed.saved",
              list((v) => pick(v, "id savedAt")),
            ),
            blocked: storage("harbor.feed.blocked", strings),
            votes: storage(
              "harbor.feed-prefs.v2",
              field(
                "votes",
                dictionary((v) =>
                  ["up", "down"].includes(String(object(v).vote))
                    ? pick(v, "vote ts name type altId")
                    : undefined,
                ),
                { updatedAt: 0 },
              ),
            ),
            events: {
              read: () => events.encode(getStore().events),
              write: (rows) => {
                const next = events.decode(rows, []) as DiscoverEvent[];
                replaceDiscoverEvents(next.sort((a, b) => a.ts - b.ts));
                return true;
              },
            },
          }
        : null,
    (_kind, a, b) => (Number(object(a).ts) > Number(object(b).ts) ? a : b),
  );
}

function registerReminders() {
  const sports = "harbor.sports.favourites.v1";
  const defaults = { teams: [], leagues: [], home: {} };
  registerGroups("reminders", (p) =>
    ownsDeviceStores(p)
      ? {
          titles: storage(
            "harbor.reminders.v1",
            dictionary((v, key) => {
              const r = object(v);
              if (r.id !== key || typeof r.name !== "string") return;
              return {
                ...pick(v, "id name type episodes seasons tone lastNotifiedAt createdAt"),
                poster: portableImage(r.poster),
                seenKeys: ids(r.seenKeys),
              };
            }),
          ),
          // Notification targets and prior delivery attempts belong to this device.
          sports: storage(
            "harbor.sports.reminders.v1",
            list(
              (v) => pick(v, "id name league startMs leadMinutes awaitingStartTime"),
              undefined,
              (v, old) => ({
                channels: [],
                sent: {},
                attempted: {},
                failed: [],
                ...object(old),
                ...object(v),
              }),
            ),
          ),
          teams: storage(
            sports,
            field(
              "teams",
              list(
                (v) => ({
                  ...pick(v, "id leagueKey group name abbr"),
                  logo: portableImage(object(v).logo) ?? "",
                }),
                (v) => {
                  const r = object(v);
                  return id(r.leagueKey) && id(r.id) ? r.leagueKey + ":" + r.id : undefined;
                },
              ),
              defaults,
            ),
          ),
          leagues: storage(sports, field("leagues", strings, defaults)),
          home: storage(
            sports,
            field(
              "home",
              dictionary((v) => (id(v) ? v : undefined)),
              defaults,
            ),
          ),
          personalized: storage(sports, settings("personalized")),
        }
      : null,
  );
}

// Playlist ids are generated on each device. Use the same alias for a uniquely
// named source of the same kind without sending the playlist or its credentials.
function tvSources() {
  const forward = new Map<string, string>(),
    reverse = new Map<string, string>();
  const playlists = array(readJson("harbor.iptv.playlists.v1", [])).map(object);
  for (const p of playlists) {
    if (!id(p.id) || typeof p.name !== "string" || !p.name.trim()) continue;
    const alias = "tv-" + hashStr([p.kind ?? "m3u", p.name.trim().toLowerCase()].join("|"));
    if (reverse.has(alias)) {
      forward.delete(reverse.get(alias)!);
      reverse.set(alias, "");
      continue;
    }
    reverse.set(alias, p.id);
    forward.set(p.id, alias);
  }
  function remap(key: string, map: Map<string, string>) {
    const [source, ...tail] = key.split("::");
    return [map.get(source) || source, ...tail].join("::");
  }
  function translate(rows: Record<string, unknown>, map: Map<string, string>) {
    return Object.fromEntries(
      Object.entries(rows).map(([key, v]) => {
        const k = remap(key, map);
        if (typeof v === "string" && key === v) return [k, k];
        if (object(v).id === key) return [k, { ...object(v), id: k, sourceId: k.split("::")[0] }];
        return [k, v];
      }),
    );
  }
  return (name: string, codec: Codec) => {
    // The preference may have arrived before the playlist was set up.
    let pending = false;
    const group = storage("harbor.iptv." + name, {
      encode: (raw) => {
        const rows = codec.encode(raw);
        pending = Object.keys(rows).some((key) => remap(key, reverse) !== key);
        return translate(rows, forward);
      },
      decode: (rows, old) => codec.decode(translate(rows, reverse), old),
    });
    return { ...group, needsRemap: () => pending };
  };
}

function registerLiveTv() {
  registerGroups("livetv", (p) => {
    if (!ownsDeviceStores(p)) return null;
    const tv = tvSources();
    return {
      favorites: tv(
        "favorites.v2",
        list(
          (v) => ({
            ...pick(v, "id name group tvgId sourceId"),
            logo: portableImage(object(v).logo) ?? null,
          }),
          undefined,
          (v, old) => ({ url: "", ...object(old), ...object(v) }),
        ),
      ),
      pins: tv("pins.v1", strings),
      guide: tv(
        "epgmap.v1",
        dictionary((v) => (id(v) ? v : undefined)),
      ),
      groups: tv(
        "groupPrefs.v1",
        dictionary((v) => ({ pinned: ids(object(v).pinned), hidden: ids(object(v).hidden) })),
      ),
      countries: tv(
        "countryPrefs.v1",
        dictionary((v) => ({ selected: ids(object(v).selected) })),
      ),
    };
  });
}

const audio = list(
  (v) => {
    const row = object(v);
    if (typeof row.name !== "string") return;
    const s = normalizeMusicAudio(object(row.settings));
    return {
      id: row.id,
      name: row.name,
      settings: {
        ...pick(
          s,
          "eqEnabled balance autoHeadroom replayGain eqMode eqStrength preampDb crossfeed dspBypass speed keepPitch reverb pitch",
        ),
        eqBands: s.eqBands,
        peqFilters: s.peqFilters,
      },
    };
  },
  undefined,
  (v, old) => ({
    ...object(v),
    settings: normalizeMusicAudio({
      ...object(object(old).settings),
      ...object(object(v).settings),
    }),
  }),
);
const subtitleFields =
  "subStyle subFontFamily subFontSize subFontColor subBorderColor subBorderSize subMarginY subAlignX subAssOverride subBoxOpacity subBoxColor subOpacity subLineSpacing";
export function registerPortableStores() {
  registerReaders();
  registerDiscovery();
  registerReminders();
  registerLiveTv();
  registerVideo();
  registerGames();
  registerGroups(
    "presets",
    (p) =>
      ownsDeviceStores(p)
        ? {
            subtitles: storage(
              "harbor.sub.presets.v1",
              list((v) => ({
                ...pick(v, "id name"),
                values: pick(object(v).values, subtitleFields),
              })),
            ),
            audio: storage("harbor.music.listening-profiles.v1", audio),
            stars: storage(
              "harbor.kids.learn.v1",
              dictionary((v) => (Number.isFinite(v) ? v : undefined)),
            ),
          }
        : null,
    (kind, a, b) => (kind === "stars" ? Math.max(Number(a), Number(b)) : b),
  );
}
