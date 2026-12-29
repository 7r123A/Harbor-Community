import { emitDeepLinkOpen, parseStremioOpen } from "@/lib/deep-link";
import { missingInBigPicture } from "@/lib/big-picture-links";
import { openUrl } from "@/lib/window";
import type { Stream } from "./types";

/**
 * An entry that only opens a web page has no file behind it, whatever its text says of one. Add-ons
 * also put a page beside a file or a torrent: that entry is a source like any other.
 */
export function opensPage<S extends Pick<Stream, "url" | "infoHash" | "externalUrl">>(
  s: S,
): s is S & { externalUrl: string } {
  return !s.url && !s.infoHash && !!s.externalUrl;
}

const WEB_PAGE = /^https?:\/\//i;
/** Stremio's own scheme, and what its web version shows in the address bar. */
const STREMIO = /^(stremio:\/\/|https?:\/\/([\w-]+\.)*stremio\.com\/)/i;

/** The title behind a link like `stremio:///detail/movie/tt0111161`, which Harbor opens itself. */
export function linkedTitle(url: string) {
  if (!STREMIO.test(url)) return null;
  try {
    return parseStremioOpen(url);
  } catch {
    // A broken escape, like "%E0%A4%A".
    return null;
  }
}

export function opensTitle(s: Pick<Stream, "url" | "infoHash" | "externalUrl">): boolean {
  return opensPage(s) && linkedTitle(s.externalUrl) !== null;
}

/** False when nothing was opened: the link is no title or web page, or Big Picture lacks its page. */
export function openPage(url: string): boolean {
  const title = linkedTitle(url);
  if (title) {
    if (missingInBigPicture(title.type)) return false;
    emitDeepLinkOpen(title);
  } else if (WEB_PAGE.test(url)) openUrl(url);
  else return false;
  return true;
}

/** What the button of such an entry says, before translation. */
export function pageLabel(s: Pick<Stream, "url" | "infoHash" | "externalUrl">): string {
  if (opensTitle(s)) return "View details";
  return s.externalUrl && WEB_PAGE.test(s.externalUrl) ? "Open in browser" : "External";
}
