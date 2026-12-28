import { useEffect } from "react";
import { pushBigPicture } from "@/lib/big-picture";
import { onDeepLinkOpen } from "@/lib/deep-link";

/** Pages that Big Picture does not have. */
const ELSEWHERE = new Set(["person", "manga", "ebook"]);

/**
 * Opens a linked title inside Big Picture. The source list closes too: the link may lead to the
 * title that is already open under it.
 */
export function useBpTitleLinks(shown: boolean, closeSources: () => void): void {
  useEffect(() => {
    if (!shown) return;
    return onDeepLinkOpen(({ type, id }) => {
      if (ELSEWHERE.has(type)) return;
      closeSources();
      pushBigPicture({ kind: "detail", metaId: `${type}:${id}` });
    });
  }, [shown, closeSources]);
}
