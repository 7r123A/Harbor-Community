import { useSyncExternalStore } from "react";
import type { GpAxis, GpButton } from "./protocol";

export type LiveGamepad = {
  buttons: Partial<Record<GpButton, boolean>>;
  axes: Record<GpAxis, number>;
  /** The button that selects is down. Which one that is depends on the pad it is on. */
  select: boolean;
  seq: number;
};

const EMPTY: LiveGamepad = {
  buttons: {},
  axes: { lx: 0, ly: 0, rx: 0, ry: 0 },
  select: false,
  seq: 0,
};
let state: LiveGamepad = EMPTY;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

export function setLiveButton(button: GpButton, pressed: boolean): void {
  if (!!state.buttons[button] === pressed) return;
  state = { ...state, buttons: { ...state.buttons, [button]: pressed }, seq: state.seq + 1 };
  emit();
}

export function setLiveSelect(pressed: boolean): void {
  if (state.select === pressed) return;
  state = { ...state, select: pressed, seq: state.seq + 1 };
  emit();
}

export function setLiveAxis(axis: GpAxis, value: number): void {
  const v = Math.max(-1, Math.min(1, value));
  if (Math.abs(state.axes[axis] - v) < 0.004) return;
  state = { ...state, axes: { ...state.axes, [axis]: v }, seq: state.seq + 1 };
  emit();
}

export function resetLiveGamepad(): void {
  if (state === EMPTY) return;
  state = { ...EMPTY, seq: state.seq + 1 };
  emit();
}

export function subscribeLive(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function liveAxes(): LiveGamepad["axes"] {
  return state.axes;
}

export function useLiveButtons(): LiveGamepad["buttons"] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state.buttons,
    () => EMPTY.buttons,
  );
}

export function useLiveSelect(): boolean {
  return useSyncExternalStore(
    subscribeLive,
    () => state.select,
    () => false,
  );
}

export function useLiveGamepad(): LiveGamepad {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
    () => state,
  );
}
