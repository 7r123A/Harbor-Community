import { bidiIsolate } from "@/lib/bidi";
import { hasDesktopNotifyPermission, sendDesktopNotification } from "@/lib/calendar";
import { SHOW_HARBOR_LINK } from "@/lib/deep-link";

/** For the whole Harbor: the other side picks its own id, so a limit for each device would not hold. */
const QUIET_MS = 10 * 60 * 1000;
const NAME_LENGTH = 40;
let lastAt = -Infinity;

/**
 * Tells the user that a pairing code waits for them while Harbor is behind other windows or in the
 * tray. The code itself stays inside Harbor: a notification can be read on a locked screen.
 */
export async function announcePairing(title: string, body: string): Promise<void> {
  if (document.hasFocus() || !(await hasDesktopNotifyPermission())) return;
  const now = Date.now();
  if (now - lastAt < QUIET_MS) return;
  lastAt = now;
  await sendDesktopNotification(title, body, SHOW_HARBOR_LINK);
}

/** Short enough that the question after it stays in sight, and in its own reading direction. */
export function nameInNotice(name: string): string {
  const letters = Array.from(name);
  const short = letters.length > NAME_LENGTH ? `${letters.slice(0, NAME_LENGTH).join("")}…` : name;
  return bidiIsolate(short);
}
