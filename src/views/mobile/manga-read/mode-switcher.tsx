import { GalleryHorizontal, MoveHorizontal, MoveVertical, type LucideIcon } from "lucide-react";
import { useT } from "@/lib/i18n";
import { TapPagesIcon } from "./layout-icons";
import type { LocalMode } from "./local-reader-types";

const ITEMS: { mode: LocalMode; Icon: LucideIcon }[] = [
  { mode: "book", Icon: MoveHorizontal },
  { mode: "strip", Icon: MoveVertical },
  { mode: "strip-h", Icon: GalleryHorizontal },
  { mode: "single", Icon: MoveVertical },
];

export function ModeSwitcher({
  mode,
  onPick,
}: {
  mode: LocalMode;
  onPick: (m: LocalMode) => void;
}) {
  const t = useT();
  return (
    <>
      {ITEMS.map(({ mode: m, Icon }) => {
        const tap = m === "single";
        const active = tap ? mode === "single" || mode === "double" : mode === m;
        const label = tap
          ? t("Tap sides to turn")
          : m === "book"
            ? t("Swipe sideways")
            : m === "strip"
              ? t("Long strip")
              : t("Horizontal strip");
        return (
          <button
            key={m}
            type="button"
            aria-label={label}
            aria-pressed={active}
            onClick={() => onPick(tap ? (mode === "single" ? "double" : "single") : m)}
            className={`grid h-10 min-w-0 flex-1 place-items-center rounded-full transition-transform active:scale-90 ${
              active ? "bg-accent text-canvas" : "text-ink-muted"
            }`}
          >
            {tap ? (
              <TapPagesIcon size={18} double={mode === "double"} />
            ) : (
              <Icon size={18} strokeWidth={2.2} />
            )}
          </button>
        );
      })}
    </>
  );
}
