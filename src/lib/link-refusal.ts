/** What a link leads to: a title or person, or one of Harbor's other pages. */
export type LinkTarget = "title" | "page";

/**
 * Why a link must not open here, as a text to translate. A link comes from outside, so in a child's
 * profile it would lead past the pages that choose what a child sees. On a TV, Big Picture covers
 * the other pages, so they would open where nobody sees them.
 */
export function linkRefusal(
  target: LinkTarget,
  where: { kid: boolean; coveredOnTv: boolean },
): string | null {
  if (where.kid) return "Ask a grown-up to switch profiles.";
  if (where.coveredOnTv && target === "page") return "Open this link on your phone or computer.";
  return null;
}
