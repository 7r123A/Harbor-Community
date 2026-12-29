import { useEffect } from "react";
import { emitListToast } from "@/components/lists/list-toast";
import { pushBigPicture } from "@/lib/big-picture";
import { bigPictureOpens, takeTitleLinks } from "@/lib/big-picture-links";
import { onDeepLinkOpen } from "@/lib/deep-link";
import { useT } from "@/lib/i18n";
import { linkRefusal } from "@/lib/link-refusal";
import { bpTvShell } from "./bp-logic";

/**
 * Opens a linked title inside Big Picture. The source list closes too: the link may lead to the
 * title that is already open under it. A child's profile opens none. In the window `App.tsx` says
 * so, but the TV app does not have it.
 */
export function useBpTitleLinks(shown: boolean, kid: boolean, closeSources: () => void): void {
  const t = useT();
  useEffect(() => {
    if (!shown) return;
    if (kid) {
      return onDeepLinkOpen(() => {
        if (!bpTvShell()) return;
        const reason = linkRefusal("title", { kid, coveredOnTv: false });
        if (reason) emitListToast(t(reason), "error");
      });
    }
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
  }, [shown, kid, closeSources, t]);
}
