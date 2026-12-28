import { emitDeepLinkOpen, parseStremioOpen } from "@/lib/deep-link";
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

/** The title behind a link like `stremio:///detail/movie/tt0111161`, which Harbor opens itself. */
function linkedTitle(url: string) {
  if (!url.startsWith("stremio://")) return null;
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

/** False when the link is neither a title nor a web page, so nothing was opened. */
export function openPage(url: string): boolean {
  const title = linkedTitle(url);
  if (title) emitDeepLinkOpen(title);
  else if (/^https?:\/\//i.test(url)) openUrl(url);
  else return false;
  return true;
}

/** What the button of such an entry says, before translation. */
export function pageLabel(s: Pick<Stream, "url" | "infoHash" | "externalUrl">): string {
  return opensTitle(s) ? "View details" : "Open in browser";
}
