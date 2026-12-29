import { useRef } from "react";
import type { RemoteCommand, RemoteSnapshot } from "./protocol";

type Heard = Pick<RemoteSnapshot, "volume" | "muted" | "maxVolume">;

/**
 * What one press of the remote asks for, or null when there is nothing to change. As with the
 * wheel and the keys, a step while muted goes on from the volume that is shown.
 *
 * A host can play louder than 1. One that does not say how loud stops at 1 itself, so asking it
 * for more from above 1 would turn the volume down.
 */
export function volumeStep(
  { volume, muted, maxVolume }: Heard,
  step: number,
): RemoteCommand | null {
  const loudest = maxVolume ?? 1;
  if (step > 0 && volume >= loudest) return muted ? { action: "setMuted", muted: false } : null;
  return { action: "setVolume", volume: Math.max(0, Math.min(loudest, volume + step)) };
}

/** The host needs a moment to report a change. A press within it goes on from the last one. */
const ANSWER_MS = 1200;

export function useVolumeSteps(
  snapshot: Heard,
  sendCommand: (command: RemoteCommand) => void,
): (step: number) => void {
  const asked = useRef<{ volume: number; at: number } | null>(null);
  return (step) => {
    const last = asked.current;
    const now = Date.now();
    const heard =
      last && now - last.at < ANSWER_MS
        ? { ...snapshot, volume: last.volume, muted: false }
        : snapshot;
    const command = volumeStep(heard, step);
    if (!command) return;
    if (command.action === "setVolume") asked.current = { volume: command.volume, at: now };
    sendCommand(command);
  };
}
