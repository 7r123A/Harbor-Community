import { useEffect } from "react";
import { pushBigPicture } from "@/lib/big-picture";
import { bigPictureOpens, takeTitleLinks } from "@/lib/big-picture-links";
import { onDeepLinkOpen } from "@/lib/deep-link";

/**
 * Opens a linked title inside Big Picture. The source list closes too: the link may lead to the
 * title that is already open under it.
 */
export function useBpTitleLinks(shown: boolean, closeSources: () => void): void {
  useEffect(() => {
    if (!shown) return;
    const release = takeTitleLinks();
    const stop = onDeepLinkOpen(({ type, id, videoId }) => {
      if (!bigPictureOpens(type)) return;
      const personId = Number(id);
      if (type === "person" && !(Number.isInteger(personId) && personId > 0)) return;
      closeSources();
      pushBigPicture(
        type === "person"
          ? { kind: "person", personId, name: "" }
          : { kind: "detail", metaId: `${type}:${id}`, ...(videoId ? { videoId } : {}) },
      );
    });
    return () => {
      stop();
      release();
    };
  }, [shown, closeSources]);
}
