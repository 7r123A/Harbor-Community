import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBigPictureActive } from "@/lib/big-picture";
import { detectLayout, padName } from "@/lib/gamepad/layout";
import type { GamepadInfo } from "@/lib/gamepad/store";
import { useNewPad } from "@/lib/gamepad/use-new-pad";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
const ControllerSvg = lazy(() =>
  import("@/views/settings/controllers-panel/controller-svg").then((m) => ({
    default: m.ControllerSvg,
  })),
);

const SHOW_MS = 4200;

export function ControllerConnectedToast() {
  const t = useT();
  const { settings } = useSettings();
  // Big Picture says so itself.
  const bigPicture = useBigPictureActive();
  const [pad, setPad] = useState<GamepadInfo | null>(null);
  const [shown, setShown] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useNewPad((fresh) => {
    if (bigPicture) return;
    setPad(fresh);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setShown(false), SHOW_MS);
  });

  useEffect(() => {
    if (!pad) return;
    const id = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(id);
  }, [pad]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  if (!pad || bigPicture || !settings.controllerSupportEnabled) return null;
  const layout = detectLayout([pad.name]) ?? "xbox";

  return createPortal(
    <div
      style={{
        bottom: "calc(2rem + var(--harbor-music-dock, 0px) + var(--harbor-viewport-bottom, 0px))",
      }}
      className="pointer-events-none fixed inset-x-0 bottom-8 z-[9998] flex justify-center px-6"
      onTransitionEnd={() => {
        if (!shown) setPad(null);
      }}
    >
      <div
        className={`flex items-center gap-4 rounded-lg bg-elevated px-5 py-3.5 ring-1 ring-edge shadow-[0_10px_30px_-12px_rgba(0,0,0,0.6)] transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
          shown ? "translate-y-0 opacity-100" : "translate-y-6 opacity-0"
        }`}
      >
        <span className="w-[78px] shrink-0">
          <Suspense fallback={null}>
            <ControllerSvg layout={layout} compact />
          </Suspense>
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="text-[13.5px] font-semibold text-ink">{t("Controller connected")}</span>
          <span className="max-w-[260px] truncate text-[12px] text-ink-subtle">
            {padName(pad.name)}
          </span>
        </span>
      </div>
    </div>,
    document.body,
  );
}
