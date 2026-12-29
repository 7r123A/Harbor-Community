import { useEffect, useRef } from "react";
import { leavePausedVideoKeys } from "@/lib/media-session";
import type { PlayerBridge, PlayerSnapshot } from "@/lib/player/bridge";
import { useSettings } from "@/lib/settings";

/** Leaves the media keys to other apps once a video is paused and left, unless the setting keeps them. */
export function usePausedMediaKeys({
  bridgeRef,
  snapRef,
  casting,
}: {
  bridgeRef: React.RefObject<PlayerBridge | null>;
  snapRef: React.RefObject<PlayerSnapshot>;
  casting: boolean;
}) {
  const { mediaKeysInBackground } = useSettings().settings;
  const castingRef = useRef(casting);
  castingRef.current = casting;

  useEffect(() => {
    if (mediaKeysInBackground) return;
    return leavePausedVideoKeys(
      () =>
        snapRef.current.status === "paused" &&
        // The film goes on at the TV, or in a window of its own: that is not leaving it.
        !castingRef.current &&
        !bridgeRef.current?.capabilities().external,
    );
  }, [bridgeRef, snapRef, mediaKeysInBackground]);
}
