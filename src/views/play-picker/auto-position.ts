import { isStreamDead } from "@/lib/dead-streams";
import type { ScoredStream } from "@/lib/streams/types";

// Outlives the picker: it closes when the player opens and comes back when the source failed.
let last: { key: string; index: number; stream: ScoredStream } | null = null;

/** Where autoplay goes on in the list. Without an earlier online pick for this target it starts from the first source. */
export function autoStart(attempt: number, key = ""): number {
  if (attempt === 0) {
    last = null;
    return 0;
  }
  // The earlier attempt may have played a home-server copy, a local file or another title.
  if (!last || last.key !== key) return 0;
  // A source marked dead has left the list, so the next one already stands in its place.
  return isStreamDead(last.stream) ? last.index : last.index + 1;
}

export function rememberAutoPick(index: number, stream: ScoredStream, key = ""): void {
  last = { key, index, stream };
}

/** A playback that did not go through the picker's online list has no online pick to continue from. */
export function resetAutoPosition(): void {
  last = null;
}
