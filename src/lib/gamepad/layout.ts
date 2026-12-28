import type { GpButton } from "./protocol";

export type Layout = "xbox" | "ps" | "nintendo";

const SONY = /dualsense|dualshock|playstation|\bps[2-5]\b|vendor:\s*0*54c|\bsony\b/i;
const NINTENDO = /nintendo|joy-?con|^pro controller\b|vendor:\s*0*57e/i;

export function detectLayout(names: readonly string[]): Layout | null {
  for (const name of names) if (SONY.test(name)) return "ps";
  for (const name of names) if (NINTENDO.test(name)) return "nintendo";
  return names.length > 0 ? "xbox" : null;
}

const LABEL: Record<Layout, Partial<Record<GpButton, string>>> = {
  xbox: { south: "A", east: "B", west: "X", north: "Y", lb: "LB", rb: "RB" },
  ps: { south: "×", east: "○", west: "□", north: "△", lb: "L1", rb: "R1" },
  nintendo: { south: "B", east: "A", west: "Y", north: "X", lb: "L", rb: "R" },
};

/** What is printed on a button. Never translated. */
export function buttonLabel(button: GpButton, layout: Layout): string {
  return LABEL[layout][button] ?? "";
}

/** Which face button selects. The other one goes back. */
export type ControllerConfirm = "auto" | "south" | "east";

export function sanitizeControllerConfirm(value: unknown): ControllerConfirm {
  return value === "south" || value === "east" ? value : "auto";
}

/** Nintendo prints A on the right and selects with it. Every other maker selects at the bottom. */
export function confirmButton(setting: ControllerConfirm, layout: Layout | null): "south" | "east" {
  if (setting === "south" || setting === "east") return setting;
  return layout === "nintendo" ? "east" : "south";
}

/** The button Harbor acts on, once selecting and going back are where the user wants them. */
export function actingButton(button: GpButton, confirm: "south" | "east"): GpButton {
  if (confirm === "south") return button;
  return button === "south" ? "east" : button === "east" ? "south" : button;
}

/** The name without the ids that the browser adds: "Pro Controller (Vendor: 057e Product: 2009)". */
export function padName(name: string): string {
  return name.replace(/\s*\((?:STANDARD GAMEPAD\s*)?Vendor:.*$/i, "").trim() || name;
}
