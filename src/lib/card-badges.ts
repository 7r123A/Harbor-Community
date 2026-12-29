import type { Meta } from "@/lib/cinemeta";
import { daysFromTodayLocal } from "@/lib/dates";

export type BadgeTone = "default" | "accent";

/** Half a year, so that a film is still new when it leaves the cinema and can be watched at home. */
const NEW_FOR_DAYS = 180;

export function isNewTitle(meta: Meta): boolean {
  const days = daysFromTodayLocal(meta.releaseDate || meta.released);
  if (days !== null) return days <= 0 && days >= -NEW_FOR_DAYS;
  // Only a year: this one, and until the end of February the last one, or December would drop out overnight.
  const now = new Date();
  const years =
    now.getMonth() < 2 ? [now.getFullYear(), now.getFullYear() - 1] : [now.getFullYear()];
  return years.map(String).includes(meta.releaseInfo ?? "");
}

export function deriveBadge(meta: Meta): { label: string; tone?: BadgeTone } | null {
  return isNewTitle(meta) ? { label: "New" } : null;
}

export function isInCinema(meta: Meta): boolean {
  return meta.type === "movie" && meta.inTheaters === true;
}

export function isRerun(meta: Meta): boolean {
  if (meta.type !== "movie" || !meta.releaseDate) return false;
  const released = Date.parse(meta.releaseDate);
  return !Number.isNaN(released) && (Date.now() - released) / (1000 * 60 * 60 * 24 * 30.44) > 9;
}
