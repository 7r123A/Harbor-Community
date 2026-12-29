import type { Settings } from "@/lib/settings/types";
import type { PlayableCopy } from "./types";

export type PlaybackSourceDecision =
  | { kind: "chooser"; reason: "ask" | "missing" | "ambiguous" }
  | { kind: "local" }
  | { kind: "online" }
  | { kind: "home-server"; copy: PlayableCopy };

export function decidePlaybackSource(
  settings: Pick<Settings, "playbackSourcePreference" | "preferredMediaServerId">,
  localCount: number,
  serverCopies: PlayableCopy[],
): PlaybackSourceDecision {
  const preference = settings.playbackSourcePreference;
  if (preference === "online") return { kind: "online" };
  if (localCount === 0 && serverCopies.length === 0) return { kind: "online" };
  if (preference === "ask") return { kind: "chooser", reason: "ask" };
  if (preference === "local")
    return localCount > 0 ? { kind: "local" } : { kind: "chooser", reason: "missing" };
  const copies = settings.preferredMediaServerId
    ? serverCopies.filter((copy) => copy.connectionId === settings.preferredMediaServerId)
    : serverCopies;
  if (copies.length === 0) return { kind: "chooser", reason: "missing" };
  if (copies.length !== 1) return { kind: "chooser", reason: "ambiguous" };
  return { kind: "home-server", copy: copies[0] };
}

/** Automatic source choice in the picker when the viewer prefers a home server. */
export type HomeServerAutoDecision =
  | { kind: "play"; copy: PlayableCopy }
  | { kind: "choose" }
  | { kind: "online" };

export function decideHomeServerAuto(
  settings: Pick<Settings, "preferredMediaServerId">,
  copies: readonly PlayableCopy[],
  isActive: (connectionId: string | undefined) => boolean,
): HomeServerAutoDecision {
  if (copies.length === 0) return { kind: "online" };
  const active = copies.filter((copy) => isActive(copy.connectionId));
  // No active copy left: fall back to the normal online auto-play while the
  // offline copies stay visible in the list.
  if (active.length === 0) return { kind: "online" };
  const preferred = settings.preferredMediaServerId;
  const pool = preferred ? active.filter((copy) => copy.connectionId === preferred) : active;
  return pool.length === 1 ? { kind: "play", copy: pool[0] } : { kind: "choose" };
}

export type HomeServerContinuityDecision =
  | { kind: "play"; copy: PlayableCopy }
  | { kind: "choose" }
  | { kind: "none" };

/** Choosing the copy of a later episode on the server that was already playing. */
export function decideHomeServerContinuity(
  copies: readonly PlayableCopy[],
  connectionId: string | null | undefined,
): HomeServerContinuityDecision {
  if (!connectionId) return { kind: "none" };
  const matches = copies.filter((copy) => copy.connectionId === connectionId);
  if (matches.length === 0) return { kind: "none" };
  return matches.length === 1 ? { kind: "play", copy: matches[0] } : { kind: "choose" };
}

/**
 * Whether a saved server history may continue playback automatically. "ask"
 * opens the chooser and "local" keeps its own local-first policy.
 */
export function homeServerContinuityPreferenceAllows(
  preference: Settings["playbackSourcePreference"] | undefined,
): boolean {
  return preference === "online" || preference === "home-server";
}
