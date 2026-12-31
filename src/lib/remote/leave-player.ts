import { useCallback, useEffect, useRef } from "react";
import type { RemoteCommand, RemoteSnapshot } from "./protocol";

/** How long an older Harbor gets to close the player after Back, and to say that it did. */
const OLDER_HOST_MS = 2500;

type Send = (command: RemoteCommand) => boolean;

/**
 * "Leave", once the remote's own question is answered. Back alone is not enough for that: it closes
 * a panel first, does nothing in a locked player and asks again on a television.
 *
 * `leave` is false when nothing could be sent, so that the question can stay. `stay` calls off what
 * an older Harbor would still be sent.
 */
export function useLeavePlayer(
  snapshot: RemoteSnapshot,
  sendCommand: Send,
): { leave: (home: boolean) => boolean; stay: () => void } {
  const latest = useRef(snapshot);
  latest.current = snapshot;
  const timer = useRef<number | undefined>(undefined);
  const stay = useCallback(() => window.clearTimeout(timer.current), []);
  useEffect(() => stay, [stay]);

  const leave = useCallback(
    (home: boolean) => {
      stay();
      const { canLeave, backCloses, mediaId } = latest.current;
      if (canLeave) return sendCommand({ action: "leavePlayer", home });
      const goHome = () => sendCommand({ action: "goView", view: "home" });
      if (home) return goHome();
      const sent = sendCommand({ action: "nav", key: "back" });
      // Harbor 1.1.0 and older often stay in the player on Back. Home always closes it there.
      if (sent && !backCloses)
        timer.current = window.setTimeout(() => {
          const now = latest.current;
          if (!now.idle && now.mediaId === mediaId) goHome();
        }, OLDER_HOST_MS);
      return sent;
    },
    [sendCommand, stay],
  );
  return { leave, stay };
}
