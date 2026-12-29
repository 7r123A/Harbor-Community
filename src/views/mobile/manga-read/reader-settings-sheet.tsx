import { Sun } from "lucide-react";
import type { NightReadingState } from "@/lib/manga/use-night-reading";
import { useT } from "@/lib/i18n";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import { NightReadingSettings } from "@/views/manga/manga-reader/night-reading-settings";
import { useRegisterSheet } from "../mobile-sheet-lock";
import { SHEET_EXIT_CSS, useSheetDrag, useSheetPresence } from "../remote-extras";
import { OptionButton, SettingSwitch } from "../manga-remote/manga-settings-sheet";
import { RemoteUpscaleControl } from "./remote-upscale-control";

export function LocalReaderSettingsSheet({
  open,
  onClose,
  night,
  showPreview,
  onTogglePreview,
  rtl,
  onSetDirection,
  privateReading,
  onTogglePrivate,
}: {
  open: boolean;
  onClose: () => void;
  night: NightReadingState;
  showPreview: boolean;
  onTogglePreview: (show: boolean) => void;
  rtl: boolean;
  onSetDirection: (rtl: boolean) => void;
  privateReading?: boolean;
  onTogglePrivate?: () => void;
}) {
  const reduce = useReducedMotion();
  const t = useT();
  const { render, leaving } = useSheetPresence(open);
  const { handleProps, panelStyle } = useSheetDrag(onClose);
  useRegisterSheet(open);

  if (!render) return null;

  return (
    <div
      className={`fixed inset-0 z-[70] flex flex-col justify-end bg-black/60 backdrop-blur-sm ${leaving ? "harbor-sheet-scrim-out" : reduce ? "" : "animate-fade-in"}`}
      onClick={onClose}
    >
      <style>{SHEET_EXIT_CSS}</style>
      <div
        className={`flex max-h-[78vh] flex-col overflow-y-auto rounded-t-2xl border-t border-edge-soft/60 bg-elevated ${leaving ? "harbor-sheet-panel-out" : reduce ? "" : "animate-in slide-in-from-bottom-4 duration-300"}`}
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 20px)", ...panelStyle }}
        onClick={(e) => e.stopPropagation()}
      >
        <div {...handleProps} className="shrink-0 cursor-grab touch-none active:cursor-grabbing">
          <div className="mx-auto mt-3 h-1 w-10 rounded-full bg-ink/20" />
          <div className="flex items-center gap-2 px-5 pb-3 pt-4">
            <Sun size={18} className="text-accent" />
            <h3 className="text-[16px] font-semibold text-ink">{t("Reader settings")}</h3>
          </div>
        </div>

        <div className="flex flex-col gap-5 px-4 pb-2">
          <RemoteUpscaleControl />
          <section className="flex shrink-0 flex-col gap-3 rounded-2xl border border-edge-soft/60 bg-surface/50 p-4">
            <NightReadingSettings night={night} />
          </section>
          {onTogglePrivate && (
            <SettingSwitch
              active={!!privateReading}
              label={t("Private reading")}
              description={t(
                "Reading history, trackers and manga Discord presence are paused. Existing history and cached images are not removed.",
              )}
              onPick={onTogglePrivate}
            />
          )}
          <section className="flex flex-col gap-2">
            <span className="px-1 text-[12px] font-semibold uppercase tracking-[0.1em] text-ink-subtle">
              {t("Direction")}
            </span>
            <div className="flex gap-2">
              <OptionButton
                active={!rtl}
                label={t("Left to right")}
                onPick={() => onSetDirection(false)}
              />
              <OptionButton
                active={rtl}
                label={t("Right to left")}
                onPick={() => onSetDirection(true)}
              />
            </div>
          </section>
          <section className="flex flex-col gap-2">
            <span className="px-1 text-[12px] font-semibold uppercase tracking-[0.1em] text-ink-subtle">
              {t("Strip preview")}
            </span>
            <div className="flex gap-2">
              <OptionButton
                active={showPreview}
                label={t("Show pages")}
                onPick={() => onTogglePreview(true)}
              />
              <OptionButton
                active={!showPreview}
                label={t("Hide pages")}
                onPick={() => onTogglePreview(false)}
              />
            </div>
            <p className="px-1 text-[12px] leading-snug text-ink-subtle">
              {t("Hidden strips scroll numbered pages with the same sync.")}
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
