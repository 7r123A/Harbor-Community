import { useEffect, useRef } from "react";
import { finishBeforeClosing } from "@/lib/auto-download/closing-work";
import { shareDeepLink } from "@/lib/deep-link";
import {
  downloadsSnapshot,
  subscribeDownloads,
  type DownloadItem,
} from "@/lib/download/downloads-store";
import { useT } from "@/lib/i18n";

/** Calls back once for each episode of an automatic download that finishes from now on. */
export function watchReadyEpisodes(ready: (item: DownloadItem) => void): () => void {
  const unfinished = new Set<string>();
  const look = () => {
    for (const item of downloadsSnapshot()) {
      if (!item.auto) continue;
      if (item.status !== "done") unfinished.add(item.id);
      else if (unfinished.delete(item.id)) ready(item);
    }
  };
  look();
  return subscribeDownloads(look);
}

export function useReadyEpisodeNotices(): void {
  const t = useT();
  const translate = useRef(t);
  translate.current = t;
  useEffect(() => {
    const announce = async (item: DownloadItem) => {
      const { hasDesktopNotifyPermission, sendDesktopNotification } =
        await import("@/lib/calendar");
      if (!(await hasDesktopNotifyPermission())) return;
      await sendDesktopNotification(
        item.title,
        translate.current("{episode} is ready to watch", {
          episode: `S${item.season}E${item.episode}`,
        }),
        shareDeepLink("series", item.metaId),
        item.poster ?? undefined,
      );
    };
    return watchReadyEpisodes((item) => finishBeforeClosing(announce(item)));
  }, []);
}
