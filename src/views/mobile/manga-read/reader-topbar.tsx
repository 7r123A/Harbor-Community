import { Maximize, Minimize, Settings, X } from "lucide-react";
import { useT } from "@/lib/i18n";

export function ReaderTopbar({
  chapterLabel,
  pageLabel,
  fullscreen,
  onExit,
  onToggleFullscreen,
  onOpenSettings,
}: {
  chapterLabel: string;
  pageLabel: string;
  fullscreen: boolean;
  onExit: () => void;
  onToggleFullscreen: () => void;
  onOpenSettings: () => void;
}) {
  const t = useT();
  return (
    <div
      className="bg-gradient-to-b from-[#0b0b0d]/95 via-[#0b0b0d]/70 to-transparent pb-7"
      style={{ paddingTop: "calc(env(safe-area-inset-top, 0px) + 10px)" }}
    >
      <div className="flex items-center gap-2 px-3">
        <button
          type="button"
          aria-label={t("Back to remote")}
          onClick={onExit}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-muted transition-transform active:scale-90 motion-reduce:transition-none"
        >
          <X size={22} strokeWidth={2.2} />
        </button>
        <span className="ms-auto" />
        <button
          type="button"
          aria-label={fullscreen ? t("Exit fullscreen") : t("Fullscreen")}
          aria-pressed={fullscreen}
          title={fullscreen ? t("Exit fullscreen") : t("Fullscreen")}
          onClick={onToggleFullscreen}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-muted transition-transform active:scale-90 motion-reduce:transition-none"
        >
          {fullscreen ? (
            <Minimize size={20} strokeWidth={2.2} />
          ) : (
            <Maximize size={20} strokeWidth={2.2} />
          )}
        </button>
        <button
          type="button"
          aria-label={t("Reader settings")}
          title={t("Reader settings")}
          onClick={onOpenSettings}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-muted transition-transform active:scale-90 motion-reduce:transition-none"
        >
          <Settings size={20} strokeWidth={2.2} />
        </button>
      </div>
      {(chapterLabel || pageLabel) && (
        <div className="mt-3 flex justify-center px-3">
          <div className="flex max-w-[86%] items-center gap-2 rounded-full bg-elevated/70 px-4 py-1.5 ring-1 ring-edge-soft/50 backdrop-blur-xl">
            {chapterLabel && (
              <span className="truncate text-[13.5px] font-semibold text-ink">{chapterLabel}</span>
            )}
            {pageLabel && (
              <span className="shrink-0 text-[12.5px] tabular-nums text-ink-subtle">
                {pageLabel}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
