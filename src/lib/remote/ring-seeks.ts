/**
 * What a phone remote's ring does in the player: the steps it seeks by, or null when its keys go to
 * what is on the screen. That is so while the player asks where to start, because the ring answers
 * that question.
 */
export function ringSeeksFor(player: {
  ownsKeys: boolean;
  pendingResumeSec: number | null;
  backSec: number;
  forwardSec: number;
}): { backSec: number; forwardSec: number } | null {
  if (player.ownsKeys || player.pendingResumeSec != null) return null;
  return { backSec: player.backSec, forwardSec: player.forwardSec };
}
