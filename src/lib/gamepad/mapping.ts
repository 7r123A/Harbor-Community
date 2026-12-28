import { effectiveBinding, isBindingSet, type HotkeyId } from "@/lib/hotkeys";
import type { GpAxis, GpButton } from "./protocol";

export type Dir = "up" | "down" | "left" | "right";
export type NavAction =
  | Dir
  | "select"
  | "back"
  | "home"
  | "prevTab"
  | "nextTab"
  | "options"
  | "jump";

export const NAV_BUTTON: Partial<Record<GpButton, NavAction>> = {
  dup: "up",
  ddown: "down",
  dleft: "left",
  dright: "right",
  south: "select",
  east: "back",
  start: "home",
  guide: "home",
  lb: "prevTab",
  rb: "nextTab",
  north: "options",
  west: "jump",
};

export const NAV_REPEATABLE = new Set<GpButton>(["dup", "ddown", "dleft", "dright"]);

/** The player's own shortcuts, so a key the user moved elsewhere takes its button along. */
export const PLAYER_BUTTON: Partial<Record<GpButton, HotkeyId>> = {
  south: "playerPlayPause",
  east: "playerClose",
  west: "playerSubtitleCycle",
  north: "playerStats",
  lb: "playerPrevEpisode",
  rb: "playerNextEpisode",
  lt: "playerSeekBack10",
  rt: "playerSeekForward10",
  dleft: "playerSeekBack10",
  dright: "playerSeekForward10",
  dup: "playerVolumeUp",
  ddown: "playerVolumeDown",
};

export const PLAYER_REPEATABLE = new Set<GpButton>(["dleft", "dright", "dup", "ddown", "lt", "rt"]);

/** Held for as long as the button is: the player speeds up while Play is held down. */
export const PLAYER_HELD = new Set<GpButton>(["south"]);

export const PLAYER_AXIS: Partial<Record<GpAxis, { neg: HotkeyId; pos: HotkeyId }>> = {
  ry: { neg: "playerVolumeUp", pos: "playerVolumeDown" },
};

export type PlayerKey = {
  key: string;
  code: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
};

function codeOf(key: string): string {
  if (key === " ") return "Space";
  if (/^[a-z]$/i.test(key)) return `Key${key.toUpperCase()}`;
  if (/^[0-9]$/.test(key)) return `Digit${key}`;
  return key.length > 1 ? key : "";
}

/** The press a stored shortcut such as "ctrl+shift+ArrowLeft" stands for. */
export function keyForBinding(binding: string): PlayerKey {
  const parts = binding === "+" || binding.endsWith("++") ? ["+"] : [binding.split("+").pop()!];
  const mods = binding.slice(0, binding.length - parts[0]!.length).split("+");
  const shiftKey = mods.includes("shift");
  const raw = parts[0] === "Space" ? " " : parts[0]!;
  return {
    key: shiftKey && /^[a-z]$/.test(raw) ? raw.toUpperCase() : raw,
    code: codeOf(raw),
    ctrlKey: mods.includes("ctrl"),
    shiftKey,
    altKey: mods.includes("alt"),
    metaKey: mods.includes("meta"),
  };
}

/** Null when the user has turned that shortcut off. */
export function playerKey(id: HotkeyId, overrides: Record<string, string>): PlayerKey | null {
  const binding = effectiveBinding(id, overrides);
  return isBindingSet(binding) ? keyForBinding(binding) : null;
}
