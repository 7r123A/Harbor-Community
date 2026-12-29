import type { Meta } from "@/lib/cinemeta";
import type { LocalEntry } from "@/lib/local-library";
import type { Settings } from "@/lib/settings";
import type { PlayEpisode, PlayerSrc } from "@/lib/view";
import { findLocalEpisodeVersions } from "./versions";
import { mediaServerConnections } from "@/lib/media-server/connections";
import { mediaServerItems } from "@/lib/media-server/index-store";
import { matchingServerItems, serverPlayableCopies } from "@/lib/media-server/selectors";
import { createMediaServerPlayerSrc } from "@/lib/media-server/playback";
import {
  decidePlaybackSource,
  type PlaybackSourceDecision,
} from "@/lib/media-server/playback-policy";
import type {
  MediaServerConnection,
  MediaServerItem,
  PlayableCopy,
} from "@/lib/media-server/types";

export type SeriesEpisodePlaybackPlan = {
  identity: { tmdbId?: number; imdbId?: string };
  local: LocalEntry[];
  connections: MediaServerConnection[];
  serverItems: MediaServerItem[];
  serverCopies: PlayableCopy[];
  decision: PlaybackSourceDecision;
};

export async function planSeriesEpisodePlayback(args: {
  meta: Meta;
  episode: Pick<PlayEpisode, "season" | "episode">;
  imdbId?: string | null;
  settings: Pick<Settings, "playbackSourcePreference" | "preferredMediaServerId">;
  /** Keep the same home server when the current episode plays from one. */
  currentServerId?: string | null;
}): Promise<SeriesEpisodePlaybackPlan> {
  const { meta, episode } = args;
  const match = meta.id.match(/^tmdb:(?:tv|series):(\d+)$/);
  const tmdbId = match ? Number(match[1]) : null;
  const imdbId = args.imdbId ?? (meta.id.startsWith("tt") ? meta.id : null);
  const local = findLocalEpisodeVersions(episode.season, episode.episode, tmdbId, imdbId);
  const identity = { tmdbId: tmdbId ?? undefined, imdbId: imdbId ?? undefined };
  const connections = mediaServerConnections();
  const indexedItems = await mediaServerItems();
  const serverItems = matchingServerItems(
    indexedItems,
    identity,
    "series",
    episode.season,
    episode.episode,
  );
  const serverCopies = serverPlayableCopies(serverItems, connections);
  const sameServer = args.currentServerId
    ? serverCopies.some((copy) => copy.connectionId === args.currentServerId)
    : false;
  const decision = decidePlaybackSource(
    sameServer
      ? {
          ...args.settings,
          playbackSourcePreference: "home-server",
          preferredMediaServerId: args.currentServerId ?? null,
        }
      : args.settings,
    local.length,
    serverCopies,
  );
  return { identity, local, connections, serverItems, serverCopies, decision };
}

export async function createServerCopyPlayerSrc(
  plan: Pick<SeriesEpisodePlaybackPlan, "connections" | "serverItems" | "identity">,
  copy: PlayableCopy,
  args: { meta: Meta; episode: PlayEpisode },
): Promise<PlayerSrc | null> {
  const item = plan.serverItems.find(
    (candidate) => candidate.connectionId === copy.connectionId && candidate.id === copy.itemId,
  );
  const connection =
    item && plan.connections.find((candidate) => candidate.id === item.connectionId);
  if (!item || !connection) return null;
  return createMediaServerPlayerSrc({
    meta: args.meta,
    imdbId: plan.identity.imdbId,
    episode: args.episode,
    connection,
    item,
    versionId: copy.version.id,
  });
}
