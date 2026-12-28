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
