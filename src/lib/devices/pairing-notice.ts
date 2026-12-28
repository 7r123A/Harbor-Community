import { hasDesktopNotifyPermission, sendDesktopNotification } from "@/lib/calendar";
import { SHOW_HARBOR_LINK } from "@/lib/deep-link";

/**
 * Tells the user that a pairing code waits for them while Harbor is behind other windows or in the
 * tray. The code itself stays inside Harbor: a notification can be read on a locked screen.
 */
export async function announcePairing(title: string, body: string): Promise<void> {
  if (document.hasFocus() || !(await hasDesktopNotifyPermission())) return;
  // The name in the title comes from the other device.
  const clean = Array.from(title, (c) => (c < " " || c === "\u007f" ? " " : c)).join("");
  await sendDesktopNotification(clean, body, SHOW_HARBOR_LINK);
}
