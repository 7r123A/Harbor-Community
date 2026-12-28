import type { Dir } from "./mapping";

/** A held stick stays held until it falls well below the point where it was taken up. */
const RELEASE = 0.7;
/** How far the other way has to lead before a tilted stick changes direction. */
const TURN = 1.25;

/**
 * The one direction a stick points in, or null while it rests.
 *
 * A thumb never pushes straight. Read one axis at a time, a push to the right that drifts up also
 * moves the highlight up, and a stick resting on the threshold moves it again and again.
 */
export function stickDirection(
  x: number,
  y: number,
  deadzone: number,
  previous: Dir | null,
): Dir | null {
  const across = Math.abs(x);
  const along = Math.abs(y);
  const reach = previous ? deadzone * RELEASE : deadzone;
  if (Math.max(across, along) < reach) return null;
  const wasAcross = previous === "left" || previous === "right";
  const sideways =
    previous === null ? across >= along : wasAcross ? along < across * TURN : across > along * TURN;
  return sideways ? (x < 0 ? "left" : "right") : y < 0 ? "up" : "down";
}
