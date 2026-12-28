import { useEffect, useRef } from "react";
import { useGamepads, type GamepadInfo } from "./store";

/**
 * Calls back with a pad that has just been connected. The name counts as well: a handheld that
 * changes its controller mode takes one pad away and puts another in the same place.
 */
export function useNewPad(onPad: (pad: GamepadInfo) => void): void {
  const pads = useGamepads();
  const seen = useRef<Set<string> | null>(null);
  const callback = useRef(onPad);
  callback.current = onPad;

  useEffect(() => {
    const before = seen.current;
    const key = (pad: GamepadInfo) => `${pad.id}:${pad.name}`;
    seen.current = new Set(pads.map(key));
    // What is there from the start is no news.
    const fresh = before && pads.find((pad) => !before.has(key(pad)));
    if (fresh) callback.current(fresh);
  }, [pads]);
}
