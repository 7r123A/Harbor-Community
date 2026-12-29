import { useMemo } from "react";
import { useSettings } from "@/lib/settings";
import { confirmButton, type Layout } from "./layout";
import type { FaceButton } from "./protocol";
import { useGamepadLayout } from "./store";

export type PadButtons = {
  layout: Layout;
  /** The face buttons that select and go back, where they sit on the pad. */
  select: FaceButton;
  back: FaceButton;
};

/** What to name in a hint, or null while no controller is connected. */
export function usePadButtons(): PadButtons | null {
  const { settings } = useSettings();
  const layout = useGamepadLayout();
  const confirm = confirmButton(settings.controllerConfirm, layout);
  return useMemo(
    () => layout && { layout, select: confirm, back: confirm === "south" ? "east" : "south" },
    [layout, confirm],
  );
}
