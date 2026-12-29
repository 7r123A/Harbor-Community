import type { RemoteSnapshot } from "./protocol";

/**
 * The volume one press of the remote asks for, or null when there is nothing to change.
 *
 * A host can play louder than 1. One that does not say how loud stops at 1 itself, so asking it
 * for more from above 1 would turn the volume down.
 */
export function steppedVolume(
  { volume, muted, maxVolume }: Pick<RemoteSnapshot, "volume" | "muted" | "maxVolume">,
  step: number,
): number | null {
  const loudest = maxVolume ?? 1;
  if (step > 0 && volume >= loudest && !muted) return null;
  return Math.max(0, Math.min(loudest, volume + step));
}
