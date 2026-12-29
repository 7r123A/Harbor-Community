import { useCallback } from "react";
import type { Meta } from "@/lib/cinemeta";
import { useView, type PlayEpisode } from "@/lib/view";
import { useSettings } from "@/lib/settings";
import { openLocalVersions } from "@/lib/player/local-versions-modal";
import { localPlayerSrc } from "@/lib/local-library/player-src";
import { metaIsAnime } from "@/lib/player/anime-src";
import { createServerCopyPlayerSrc, planSeriesEpisodePlayback } from "./episode-playback";

type PlayOpts = { autoPlay?: boolean; resume?: boolean };

export function useLocalAwareSeriesPlay() {
  const { openPicker, openPlayer } = useView();
  const { settings } = useSettings();
  return useCallback(
    async (args: {
      meta: Meta;
      episode: PlayEpisode;
      opts?: PlayOpts;
      imdbId?: string | null;
      videos?: Meta["videos"];
    }) => {
      const { meta, episode, opts, imdbId } = args;
      const srcIsAnime = metaIsAnime(meta);
      const stream = () => openPicker(meta, episode, opts);
      const plan = await planSeriesEpisodePlayback({ meta, episode, imdbId, settings });
      const { decision } = plan;
      const playServer = async (copy: (typeof plan.serverCopies)[number]) => {
        const src = await createServerCopyPlayerSrc(plan, copy, { meta, episode });
        if (src) openPlayer(src);
      };
      if (decision.kind === "online") {
        stream();
        return;
      }
      if (decision.kind === "local" && plan.local[0]) {
        openPlayer(localPlayerSrc(plan.local[0], srcIsAnime, episode));
        return;
      }
      if (decision.kind === "home-server") {
        await playServer(decision.copy);
        return;
      }
      openLocalVersions({
        title: meta.name,
        poster: meta.poster,
        entries: plan.local,
        onPlayLocal: (entry) => openPlayer(localPlayerSrc(entry, srcIsAnime, episode)),
        serverCopies: plan.serverCopies,
        onPlayServer: playServer,
        onStream: stream,
      });
    },
    [openPicker, openPlayer, settings.playbackSourcePreference, settings.preferredMediaServerId],
  );
}
