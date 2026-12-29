/** What a player icon can be. The file dialog, a dropped file and a stored layout all go by this list. */
export const ICON_FILE_TYPES: readonly string[] = [
  "image/png",
  "image/svg+xml",
  "image/webp",
  "image/jpeg",
  "image/jpg",
  "image/gif",
];

export const MAX_ICON_BYTES = 256 * 1024;

/** The picture as an address that a browser draws whole, or null when it is not one Harbor takes. */
export function playerIconUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const comma = value.indexOf(",");
  if (comma < 0 || !value.slice(comma + 1).trim()) return null;
  const head = value.slice(0, comma);
  const type = /^data:([^;]+)(?:;|$)/i.exec(head)?.[1].toLowerCase();
  if (!type || !ICON_FILE_TYPES.includes(type)) return null;
  if (/;base64$/i.test(head)) return value;
  // An address ends at a plain "#", so a drawing with fill="#fff" would arrive cut off.
  return value.replaceAll("#", "%23");
}

/** About how large the file behind such an address is. */
export function iconFileBytes(url: string): number {
  const comma = url.indexOf(",");
  const body = url.slice(comma + 1);
  if (/;base64$/i.test(url.slice(0, comma))) return Math.floor((body.length * 3) / 4);
  return body.replace(/%[0-9a-f]{2}/gi, " ").length;
}
