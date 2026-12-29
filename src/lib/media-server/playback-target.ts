import type { Meta } from "@/lib/cinemeta";
import type { PlayEpisode, PlayerSrc } from "@/lib/view";
import { mediaServerConnections } from "./connections";
import { probeMediaServerHealth } from "./health";
import { mediaServerItems } from "./index-store";
import { createMediaServerPlayerSrc } from "./playback";
import { matchingServerItems, mediaServerIdentityFor, serverPlayableCopies } from "./selectors";
import type {
  MediaServerConnection,
  MediaServerItem,
  MediaServerQuality,
  PlayableCopy,
} from "./types";

const PREPARE_TIMEOUT_MS = 15_000;

function withTimeout<T>(promise: Promise<T>, ms = PREPARE_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("The home server took too long to answer.")),
      ms,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export type HomeServerMatches = {
  connections: MediaServerConnection[];
  items: MediaServerItem[];
  copies: PlayableCopy[];
};

const NO_MATCHES: HomeServerMatches = { connections: [], items: [], copies: [] };

export async function findHomeServerMatches(args: {
  metaId: string;
  imdbId?: string | null;
  episode?: Pick<PlayEpisode, "season" | "episode" | "imdbSeason" | "imdbEpisode"> | null;
  series?: boolean;
  connectionId?: string;
  timeoutMs?: number;
}): Promise<HomeServerMatches> {
  const identity = mediaServerIdentityFor(args.metaId, args.imdbId);
  if (identity.tmdbId == null && !identity.imdbId) return NO_MATCHES;
  // Anime add-ons number episodes per entry, while home servers store the
  // show's IMDb numbering. Resolve the mapped IMDb coordinates and never guess
  // from entry-local numbers when that mapping is missing.
  const animeEntry = /^(kitsu|mal|anilist|anidb):/.test(args.metaId) && !!args.episode;
  let lookupSeason = args.episode?.season;
  let lookupEpisode = args.episode?.episode;
  if (animeEntry) {
    const imdbSeason = args.episode?.imdbSeason;
    const imdbEpisode = args.episode?.imdbEpisode;
    if (imdbSeason == null || imdbEpisode == null) return NO_MATCHES;
    lookupSeason = imdbSeason;
    lookupEpisode = imdbEpisode;
  }
  const connections = mediaServerConnections().filter(
    (connection) =>
      connection.enabled && (!args.connectionId || connection.id === args.connectionId),
  );
  if (connections.length === 0) return NO_MATCHES;
  const enabledIds = new Set(connections.map((connection) => connection.id));
  const indexed = await withTimeout(
    mediaServerItems(connections.length === 1 ? connections[0].id : undefined),
    args.timeoutMs,
  );
  const scoped = indexed.filter((item) => enabledIds.has(item.connectionId));
  const kind = args.series || args.episode ? "series" : "movie";
  const items = matchingServerItems(scoped, identity, kind, lookupSeason, lookupEpisode);
  return { connections, items, copies: serverPlayableCopies(items, connections) };
}

export function connectionStillCurrent(expected: MediaServerConnection): boolean {
  const current = mediaServerConnections().find(
    (connection) => connection.id === expected.id && connection.enabled,
  );
  return (
    !!current &&
    current.provider === expected.provider &&
    current.origin === expected.origin &&
    current.userId === expected.userId
  );
}

export function homeServerCopyTarget(matches: HomeServerMatches, copy: PlayableCopy) {
  const connection = matches.connections.find((entry) => entry.id === copy.connectionId);
  const item = matches.items.find(
    (entry) => entry.connectionId === copy.connectionId && entry.id === copy.itemId,
  );
  return connection && item ? { connection, item } : null;
}

export async function createHomeServerSrcForCopy(args: {
  meta: Meta;
  imdbId?: string | null;
  episode?: PlayEpisode;
  matches: HomeServerMatches;
  copy: PlayableCopy;
  quality?: MediaServerQuality;
  startPositionMs?: number;
}): Promise<PlayerSrc | null> {
  const target = homeServerCopyTarget(args.matches, args.copy);
  if (!target) return null;
  const deadline = Date.now() + PREPARE_TIMEOUT_MS;
  // matches may have been collected while a chooser stayed open: do not start a
  // stream on a server that has since been removed or reconfigured.
  if (!connectionStillCurrent(target.connection)) {
    throw new Error("This home-server copy is no longer available.");
  }
  const prepared = await withTimeout(
    (async () => {
      // Jellyfin/Emby return cached playback URLs even when the server is gone;
      // ask the server first so the caller can fall back to another source.
      const health = await probeMediaServerHealth(target.connection);
      if (health !== "active") {
        throw new Error("This home-server copy is no longer available.");
      }
      if (Date.now() > deadline || !connectionStillCurrent(target.connection)) {
        throw new Error("This home-server copy is no longer available.");
      }
      const source = await createMediaServerPlayerSrc({
        meta: args.meta,
        imdbId: args.imdbId ?? undefined,
        episode: args.episode,
        connection: target.connection,
        item: target.item,
        versionId: args.copy.version.id,
        quality: args.quality,
        startPositionMs: args.startPositionMs,
      });
      // The server can be removed, disabled or reconfigured while the request is in flight.
      if (Date.now() > deadline || !connectionStillCurrent(target.connection)) {
        throw new Error("This home-server copy is no longer available.");
      }
      return source;
    })(),
    Math.max(1, deadline - Date.now()),
  );
  return prepared;
}

/** Reopens the exact server copy (item, version, quality) an ActualPlayback pointed at. */
export async function prepareHomeServerSrc(
  src: PlayerSrc,
  positionMs: number,
  timeoutMs = PREPARE_TIMEOUT_MS,
): Promise<PlayerSrc> {
  const context = src.homeServer;
  if (!context) throw new Error("This is not home-server playback.");
  const connection = mediaServerConnections().find(
    (entry) => entry.id === context.connectionId && entry.enabled,
  );
  if (!connection) throw new Error("This home-server copy is no longer available.");
  const deadline = Date.now() + timeoutMs;
  return withTimeout(
    (async () => {
      // A saved session must not resume a dead server address: probe the server
      // and let the caller's fallback take over when it is unreachable.
      const health = await probeMediaServerHealth(connection);
      if (health !== "active") {
        throw new Error("This home-server copy is no longer available.");
      }
      if (Date.now() >= deadline || !connectionStillCurrent(connection)) {
        throw new Error("This home-server copy is no longer available.");
      }
      const item = (await mediaServerItems(context.connectionId)).find(
        (entry) => entry.id === context.itemId,
      );
      if (!item || !item.versions.some((version) => version.id === context.versionId)) {
        throw new Error("This home-server copy is no longer available.");
      }
      // A slow index read must not start a playback session after the caller
      // already timed out and fell back to another source.
      if (Date.now() >= deadline || !connectionStillCurrent(connection)) {
        throw new Error("This home-server copy is no longer available.");
      }
      const prepared = await createMediaServerPlayerSrc({
        meta: src.meta,
        imdbId: src.imdbId,
        episode: src.episode,
        connection,
        item,
        versionId: context.versionId,
        quality: context.quality,
        startPositionMs: positionMs,
      });
      if (Date.now() > deadline || !connectionStillCurrent(connection)) {
        throw new Error("This home-server copy is no longer available.");
      }
      return prepared;
    })(),
    timeoutMs,
  );
}
