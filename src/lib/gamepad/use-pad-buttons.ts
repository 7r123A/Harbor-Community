import { useMemo } from "react";
import { useSettings } from "@/lib/settings";
import { confirmButton, detectLayout, type Layout } from "./layout";
import type { FaceButton } from "./protocol";
import { useGamepads } from "./store";

export type PadButtons = {
  layout: Layout;
  /** The face buttons that select and go back, where they sit on the pad. */
  select: FaceButton;
  back: FaceButton;
};

/** What to name in a hint, or null while no controller is connected. */
export function usePadButtons(): PadButtons | null {
  const pads = useGamepads();
  const { settings } = useSettings();
  const layout = detectLayout(pads.map((pad) => pad.name));
  const confirm = confirmButton(settings.controllerConfirm, layout);
  return useMemo(
    () => layout && { layout, select: confirm, back: confirm === "south" ? "east" : "south" },
    [layout, confirm],
  );
}
