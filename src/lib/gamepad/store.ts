import { useSyncExternalStore } from "react";
import { detectLayout, type Layout } from "./layout";
import type { GamepadInfo } from "./protocol";

export type { GamepadInfo } from "./protocol";

let gamepads: GamepadInfo[] = [];
let inHand: number | null = null;
const listeners = new Set<() => void>();

export function publishGamepads(list: GamepadInfo[]): void {
  gamepads = list;
  for (const notify of listeners) notify();
}

/** The pad a button was pressed on last. Hints name its buttons while several are connected. */
export function noteGamepadInHand(id: number): void {
  if (id === inHand) return;
  inHand = id;
  for (const notify of listeners) notify();
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

function getSnapshot(): GamepadInfo[] {
  return gamepads;
}

export function useGamepads(): GamepadInfo[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** The make of the pad in hand, or of all of them until one is used. Null without a pad. */
export function useGamepadLayout(): Layout | null {
  const pads = useGamepads();
  const id = useSyncExternalStore(
    subscribe,
    () => inHand,
    () => inHand,
  );
  const used = pads.filter((pad) => pad.id === id);
  return detectLayout((used.length > 0 ? used : pads).map((pad) => pad.name));
}
