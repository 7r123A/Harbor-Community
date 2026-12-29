import { ChevronsLeft, ChevronsRight } from "lucide-react";
import { isRtl, useT, useUiLanguage } from "@/lib/i18n";

export function ReaderDock({
  hasPrev,
  hasNext,
  nextLeft,
  onPrev,
  onNext,
  center,
}: {
  hasPrev: boolean;
  hasNext: boolean;
  nextLeft: boolean;
  onPrev: () => void;
  onNext: () => void;
  center: React.ReactNode;
}) {
  const t = useT();
  const flow = nextLeft === isRtl(useUiLanguage()) ? "" : "flex-row-reverse";
  const Back = nextLeft ? ChevronsRight : ChevronsLeft;
  const Forward = nextLeft ? ChevronsLeft : ChevronsRight;
  return (
    <div
      className="bg-gradient-to-t from-[#0b0b0d]/95 to-transparent pt-9"
      style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 14px)" }}
    >
      <div className={`flex ${flow} items-center justify-center gap-2 px-4`}>
        <DockButton label={t("Previous chapter")} disabled={!hasPrev} onPress={onPrev}>
          <Back size={24} strokeWidth={2.2} />
        </DockButton>
        <div
          role="group"
          aria-label={t("Control layout")}
          className="flex min-w-0 flex-1 items-center gap-1 rounded-full bg-elevated/60 p-1 ring-1 ring-edge-soft/50"
        >
          {center}
        </div>
        <DockButton label={t("Next chapter")} disabled={!hasNext} onPress={onNext}>
          <Forward size={24} strokeWidth={2.2} />
        </DockButton>
      </div>
    </div>
  );
}

function DockButton({
  label,
  disabled,
  onPress,
  children,
}: {
  label: string;
  disabled: boolean;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onPress}
      className="grid h-[54px] w-[54px] shrink-0 place-items-center rounded-full bg-elevated/60 text-ink ring-1 ring-edge-soft/50 transition-transform duration-100 active:scale-90 disabled:opacity-30 disabled:active:scale-100"
    >
      {children}
    </button>
  );
}
