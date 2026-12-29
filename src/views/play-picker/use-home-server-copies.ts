import { useEffect, useState } from "react";
import {
  mediaServerConnections,
  subscribeMediaServerConnections,
} from "@/lib/media-server/connections";
import { findHomeServerMatches, type HomeServerMatches } from "@/lib/media-server/playback-target";
import type { MediaServerConnection } from "@/lib/media-server/types";

type Entry = { key: string; loaded: boolean; matches: HomeServerMatches };

const NO_MATCHES: HomeServerMatches = { connections: [], items: [], copies: [] };
const INITIAL: Entry = { key: "", loaded: false, matches: NO_MATCHES };

function connectionsSignature(connections: MediaServerConnection[]): string {
  return connections
    .map(
      (connection) =>
        `${connection.id}:${connection.provider}:${connection.origin}:${connection.userId}:${
          connection.enabled ? 1 : 0
        }`,
    )
    .sort()
    .join("|");
}

function filterMatches(matches: HomeServerMatches, excludedKey: string): HomeServerMatches {
  if (!excludedKey) return matches;
  const excluded = new Set(excludedKey.split(","));
  const connections = matches.connections.filter((connection) => !excluded.has(connection.id));
  const ids = new Set(connections.map((connection) => connection.id));
  return {
    connections,
    items: matches.items.filter((item) => ids.has(item.connectionId)),
    copies: matches.copies.filter((copy) => !!copy.connectionId && ids.has(copy.connectionId)),
  };
}

export function useHomeServerCopies(args: {
  metaId: string;
  imdbId?: string | null;
  episode?: {
    season: number;
    episode: number;
    imdbSeason?: number;
    imdbEpisode?: number;
  } | null;
  series?: boolean;
  enabled?: boolean;
  excludeConnectionIds?: readonly string[];
}) {
  const { metaId, imdbId, episode, series = false, enabled = true } = args;
  const season = episode?.season;
  const episodeNo = episode?.episode;
  const imdbSeason = episode?.imdbSeason;
  const imdbEpisode = episode?.imdbEpisode;
  const excludedKey = [...new Set(args.excludeConnectionIds ?? [])].sort().join(",");
  const key = JSON.stringify([
    metaId,
    imdbId ?? "",
    season ?? "",
    episodeNo ?? "",
    imdbSeason ?? "",
    imdbEpisode ?? "",
    series,
    enabled,
    excludedKey,
  ]);
  const [entry, setEntry] = useState<Entry>(INITIAL);

  useEffect(() => {
    if (!enabled) {
      setEntry({ key, loaded: true, matches: NO_MATCHES });
      return;
    }
    let cancelled = false;
    let revision = 0;
    let signature = connectionsSignature(mediaServerConnections());
    const load = () => {
      const request = ++revision;
      setEntry({ key, loaded: false, matches: NO_MATCHES });
      void findHomeServerMatches({
        metaId,
        imdbId,
        episode:
          season != null && episodeNo != null
            ? { season, episode: episodeNo, imdbSeason, imdbEpisode }
            : null,
        series,
        timeoutMs: 5_000,
      })
        .then((matches) => {
          if (!cancelled && request === revision)
            setEntry({ key, loaded: true, matches: filterMatches(matches, excludedKey) });
        })
        .catch(() => {
          // A broken index must not leave the picker waiting forever.
          if (!cancelled && request === revision)
            setEntry({ key, loaded: true, matches: NO_MATCHES });
        });
    };
    load();
    // Sync progress writes lastSyncAt/lastSyncResult into the connection store.
    // Those writes do not change the server list; only real connection changes reload.
    const unsubscribe = subscribeMediaServerConnections(() => {
      const next = connectionsSignature(mediaServerConnections());
      if (next === signature) return;
      signature = next;
      load();
    });
    return () => {
      cancelled = true;
      revision++;
      unsubscribe();
    };
  }, [
    key,
    metaId,
    imdbId,
    season,
    episodeNo,
    imdbSeason,
    imdbEpisode,
    series,
    enabled,
    excludedKey,
  ]);

  if (entry.key !== key) return { loaded: false, ...NO_MATCHES };
  return { loaded: entry.loaded, ...entry.matches };
}
