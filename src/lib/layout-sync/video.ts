import { cwProfileScope } from "@/lib/cw-profile";
import { hashStr } from "@/lib/feed/daily-rows-types";
import { readBase } from "@/lib/profile-sync/base-store";
import { syncIdFor } from "@/lib/profile-sync/id-map";
import { readJson } from "@/lib/profile-sync/keys";
import { ownsDeviceStores } from "./owner";
import { portableImage } from "./portable-image";
import {
  dictionary,
  field,
  id,
  ids,
  list,
  object,
  overlay,
  pick,
  registerGroups,
  settings,
  storage,
  strings,
  array,
  type Group,
  type Row,
} from "./storage-groups";

function title(v: unknown) {
  const r = object(v);
  if (!id(r.id) || typeof r.name !== "string") return;
  return { ...pick(r, "id name type"), poster: portableImage(r.poster) };
}
const entries = list(
  (v) => {
    const meta = title(v);
    if (meta) return { ...meta, ...pick(v, "addedAt imdbId") };
  },
  undefined,
  overlay,
);
function episode(v: unknown) {
  const r = object(v);
  if (!Number.isFinite(r.season) || !Number.isFinite(r.episode)) return;
  return {
    ...pick(
      r,
      "season episode name imdbId imdbSeason imdbEpisode absoluteNumber tvdbEpisodeId rating airDate runtime",
    ),
    ...(id(r.videoId) ? { videoId: r.videoId } : {}),
  };
}
function queued(v: unknown) {
  const r = object(v);
  const meta = title(r.meta);
  if (!meta) return;
  return { ...pick(r, "id addedAt"), meta, episode: episode(r.episode) };
}
function restoreQueue(v: unknown, old: unknown) {
  return {
    ...object(old),
    ...object(v),
    meta: { ...object(object(old).meta), ...object(object(v).meta) },
  };
}
function queue(p: string) {
  const key = "harbor.queue.v2.profile." + encodeURIComponent(p);
  const defaults = { items: [], history: [], resumeItemId: null, sleepAtEnd: false };
  return {
    items: storage(key, field("items", list(queued, undefined, restoreQueue), defaults)),
    following: storage(
      key,
      field(
        "subscriptions",
        list(
          (v) => {
            const r = object(v);
            const meta = title(r.meta);
            if (meta)
              return { ...pick(v, "id enabledAt checkedAt"), meta, handled: ids(r.handled) };
          },
          undefined,
          restoreQueue,
        ),
        defaults,
      ),
    ),
    resume: storage(key, settings("resumeItemId")),
  };
}

// Both actions for an episode must compete under one id, even when one
// device marks it watched as the other undoes an earlier mark.
function overrides(p: string): Group {
  const pairs = [true, false].map((watched) => {
    const prefix = watched ? "harbor.manualwatched" : "harbor.manualunwatched";
    return {
      watched,
      values: storage(prefix + ".v1." + p, strings),
      times: storage(
        prefix + ".at.v1." + p,
        dictionary((v) => (Number.isFinite(v) ? v : undefined)),
      ),
    };
  });
  return {
    read() {
      const out: Row = {};
      for (const pair of pairs) {
        const times = pair.times.read();
        for (const key of Object.keys(pair.values.read())) {
          const at = Number(times[key] ?? 0);
          if (!out[key] || Number(object(out[key]).at) <= at)
            out[key] = { watched: pair.watched, at };
        }
      }
      return out;
    },
    write(rows) {
      for (const pair of pairs) {
        const values: Row = {},
          times: Row = {};
        for (const [key, row] of Object.entries(rows)) {
          if (!id(key) || object(row).watched !== pair.watched) continue;
          values[key] = key;
          if (Number(object(row).at) > 0) times[key] = object(row).at;
        }
        if (!pair.values.write(values) || !pair.times.write(times)) return false;
      }
      window.dispatchEvent(new Event("harbor:watched-changed"));
      return true;
    },
  };
}

function playback(profile: string, accountId: string | null) {
  // An observed play is portable. Source selection, URLs, headers, tracks,
  // and per-profile private history are never part of the transfer.
  function project(v: unknown) {
    const r = object(v),
      src = object(r.src);
    const meta = title(src.meta);
    if (
      !meta ||
      !id(r.id) ||
      !Number.isFinite(r.playedAt) ||
      !Number.isFinite(r.durationMs) ||
      !Number.isFinite(r.positionMs) ||
      typeof r.completed !== "boolean"
    )
      return;
    return {
      ...pick(v, "id playedAt durationMs positionMs completed"),
      src: { meta, episode: episode(src.episode) },
    };
  }
  const codec = dictionary((v) => {
    const actual = object(object(v).actual),
      actor = object(actual.actor);
    if (
      actor.privateCw ||
      actor.provider ||
      actor.storageProfileId !== profile ||
      actor.accountId !== accountId
    )
      return;
    const clean = project(actual);
    if (clean) return { actual: clean };
  });
  return {
    encode: codec.encode,
    decode(rows: Row, old: unknown) {
      const next = { ...object(old) };
      for (const key of Object.keys(codec.encode(old))) {
        if (!Object.hasOwn(rows, key)) {
          const row = { ...object(next[key]) };
          delete row.actual;
          next[key] = row;
        }
      }
      for (const [key, r] of Object.entries(rows)) {
        if (!id(key)) continue;
        const local = object(next[key]);
        const actual = project(object(r).actual);
        if (!actual || Number(object(local.actual).playedAt) >= Number(object(actual).playedAt))
          continue;
        next[key] = {
          ...local,
          savedAt: Math.max(Number(local.savedAt) || 0, Number(object(actual).playedAt)),
          actual: {
            ...actual,
            actor: { profileId: profile, storageProfileId: profile, accountId },
            synced: true,
            requiresSourceRefresh: true,
            src: { ...actual.src, url: "" },
          },
        };
      }
      return next;
    },
  };
}
function watch(p: string, keys: string[]) {
  const scope = cwProfileScope(p);
  if (scope.private || scope.sharedId !== p) return null;
  const auth = readJson<{ user?: { _id?: string } } | null>("harbor.auth." + p, null);
  const account = auth?.user?._id ?? null;
  // A different Stremio sign-in can occupy the same Harbor profile later.
  // Bind the document to its owner without publishing the user id.
  const owner = "owner-" + (account ? hashStr(account) : "guest");
  const base = object(object(readBase(syncIdFor(p) + ":watchstate")).items);
  if ([...keys, ...Object.keys(base)].some((k) => k.startsWith("owner-") && k !== owner))
    return null;
  return {
    [owner]: { read: () => ({}), write: () => true },
    list: storage("harbor.watchlist.v1." + p, entries),
    positions: storage(
      "harbor.resume.v1." + p,
      dictionary((v) => (Number.isFinite(object(v).ms) ? pick(v, "ms t s pct") : undefined)),
    ),
    watching: storage(
      "harbor.localcw.v1." + p,
      dictionary((v) => {
        const t = title(v),
          r = object(v);
        if (t && !r.external)
          return {
            ...t,
            ...pick(r, "isAnime source season episode positionMs durationMs t seenAt"),
            background: portableImage(r.background),
            ...(id(r.videoId) ? { videoId: r.videoId } : {}),
          };
      }),
    ),
    events: storage(
      "harbor.watchevents.v1." + p,
      list(
        (v) => {
          const t = title(v);
          if (t) return { ...t, ...pick(v, "season episode at") };
        },
        (v) => {
          const r = object(v);
          return [r.id, r.season, r.episode, r.at].join("|");
        },
      ),
    ),
    history: storage("harbor.playback-history.v1." + p, playback(p, account)),
    overrides: overrides(p),
    series: storage(
      "harbor.manualwatched.meta.v1." + p,
      dictionary((v) => ({
        ...pick(v, "type name markedAt"),
        poster: portableImage(object(v).poster),
        background: portableImage(object(v).background),
      })),
    ),
    movies: storage("harbor.moviewatched.v1." + p, strings),
    flags: storage("harbor.watchedFlag.v1." + p, strings),
    episodes: storage("harbor.newEpisodes.dismissed.stremio." + p, strings),
    ...(ownsDeviceStores(p)
      ? {
          hidden: storage("harbor.hiddenepisodes.v1", strings),
          dismissed: storage(
            "harbor.cw.dismissed.v1",
            dictionary((v) =>
              Number.isFinite(v)
                ? v
                : Number.isFinite(object(v).t)
                  ? { t: object(v).t, a: array(object(v).a).filter(Number.isFinite) }
                  : undefined,
            ),
          ),
        }
      : {}),
  };
}

function date(v: unknown) {
  const r = object(v);
  return Number(r.at ?? r.t ?? object(r.actual).playedAt ?? v);
}
export function registerVideo() {
  registerGroups("videolists", (p) => ({
    favorites: storage("harbor.favorites.v1." + p, entries),
    characters: storage(
      "harbor.charfavorites.v1." + p,
      list(
        (v) => ({ ...pick(v, "id name addedAt"), image: portableImage(object(v).image) }),
        undefined,
        overlay,
      ),
    ),
  }));
  registerGroups("watchstate", watch, (_kind, a, b) => (date(a) > date(b) ? a : b));
  registerGroups("watchqueue", (p) => (cwProfileScope(p).private ? null : queue(p)));
}
