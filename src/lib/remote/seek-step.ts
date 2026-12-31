import { useRef } from "react";
import type { RemoteCommand, RemoteSnapshot } from "./protocol";

type Heard = Pick<RemoteSnapshot, "mediaId" | "episode" | "positionSec" | "durationSec">;

/** The host needs a moment to report the new place. A press within it goes on from the last one. */
const ANSWER_MS = 1200;

/** Rewind and forward on a remote: quick presses add up, and none goes past the end of the film. */
export function useSeekSteps(
  snapshot: Heard,
  sendCommand: (command: RemoteCommand) => void,
): (stepSec: number) => void {
  const asked = useRef<{ film: string; toSec: number; at: number } | null>(null);
  return (stepSec) => {
    const { mediaId, episode, positionSec, durationSec } = snapshot;
    const film = `${mediaId}|${episode?.season}|${episode?.episode}`;
    const last = asked.current;
    const now = Date.now();
    const goesOn = last?.film === film && now - last.at < ANSWER_MS;
    const end = durationSec > 0 ? durationSec : Infinity;
    const toSec = Math.max(0, Math.min(end, (goesOn ? last.toSec : positionSec) + stepSec));
    asked.current = { film, toSec, at: now };
    sendCommand({ action: "seek", positionSec: toSec });
  };
}
