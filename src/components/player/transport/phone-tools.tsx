import { LayoutGrid, Pin } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { isRtl, useT, useUiLanguage } from "@/lib/i18n";
import { CONTROL_META, type PlayerControlId } from "@/lib/player-chrome";
import { PlayerMenuKeys } from "../menu-keys";

const HOLD_MS = 450;
const HOLD_SLOP_PX = 10;

// The layout editor's names explain more than fits under an icon.
const SHORT_LABEL: Partial<Record<PlayerControlId, string>> = {
  cast: "playerTools.cast",
  "shader-menu": "Shaders",
  "clip-record": "playerTools.clip",
  stats: "Stats",
  pip: "playerTools.mini",
  "edit-layout": "Edit layout",
  "draw-toggle": "playerTools.draw",
};

export type PhoneTool = { id: PlayerControlId; pinned: boolean };

/**
 * The phone player's last bar button and the panel it opens. The tools stay mounted while the panel
 * is closed: a tool that opens its own menu closes the panel and still has to show that menu.
 */
export function PhoneTools({
  tools,
  renderTool,
  more,
  visible,
  fadeClassName,
  open,
  onOpenChange,
  onTogglePin,
}: {
  tools: PhoneTool[];
  renderTool: (id: PlayerControlId) => ReactNode;
  more?: ReactNode;
  visible: boolean;
  fadeClassName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Returns what to tell the person when the pin could not be changed. */
  onTogglePin: (id: PlayerControlId) => string | null;
}) {
  const t = useT();
  const dir = isRtl(useUiLanguage()) ? "rtl" : "ltr";
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const close = () => onOpenChange(false);
  const togglePin = (id: PlayerControlId) => setProblem(onTogglePin(id));

  useEffect(() => {
    if (open) return;
    setEditing(false);
    setProblem(null);
  }, [open]);

  useEffect(() => {
    if (!visible) onOpenChange(false);
  }, [visible, onOpenChange]);

  return (
    <div data-player-tools={open ? "open" : "closed"}>
      <button
        type="button"
        aria-label={t("playerTools.title")}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
        className={`flex h-12 w-12 items-center justify-center rounded-full text-white/85 active:bg-white/15 ${fadeClassName}`}
      >
        <LayoutGrid size={22} strokeWidth={1.9} />
      </button>
      {open && <div data-player-tools-dim aria-hidden onClick={close} />}
      <div
        data-player-tools-panel
        data-editing={editing || undefined}
        dir={dir}
        role="dialog"
        aria-label={t("playerTools.title")}
        data-back-layer={open ? "" : undefined}
        data-tv-focus-scope={open ? "" : undefined}
      >
        {open && <PlayerMenuKeys onClose={close} />}
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[16px] font-semibold text-ink">{t("playerTools.title")}</h2>
            <p
              role="status"
              className={`text-[12px] ${problem ? "text-danger" : "text-ink-muted"}`}
            >
              {problem ?? t(editing ? "playerTools.editHint" : "playerTools.hint")}
            </p>
          </div>
          <button
            type="button"
            aria-pressed={editing}
            onClick={() => {
              setEditing(!editing);
              setProblem(null);
            }}
            className="flex h-12 shrink-0 items-center rounded-full bg-raised px-4 text-[13px] font-medium text-ink active:opacity-80"
          >
            {t(editing ? "Done" : "Edit")}
          </button>
        </div>
        <div data-player-tools-grid>
          {tools.map(({ id, pinned }) => (
            <Tile
              key={id}
              label={t(SHORT_LABEL[id] ?? CONTROL_META[id].label)}
              pinned={pinned}
              editing={editing}
              onPin={() => togglePin(id)}
              onUsed={close}
            >
              {renderTool(id)}
            </Tile>
          ))}
          {more && (
            <Tile label={t("playerTools.links")} editing={editing} onUsed={close}>
              {more}
            </Tile>
          )}
        </div>
      </div>
    </div>
  );
}

function Tile({
  label,
  pinned = false,
  editing,
  onPin,
  onUsed,
  children,
}: {
  label: string;
  pinned?: boolean;
  /** A tap pins the tool instead of using it. */
  editing: boolean;
  onPin?: () => void;
  onUsed: () => void;
  children: ReactNode;
}) {
  const t = useT();
  const control = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number; timer: number } | null>(null);
  const held = useRef(false);

  const cancel = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };
  useEffect(() => cancel, []);

  // The tool's own menu is inside the tile too, and a press there is not one on the tool.
  const inMenu = (target: EventTarget) =>
    target instanceof Element &&
    !!target.closest("[data-tv-focus-scope]:not([data-player-tools-panel]), [data-tool-popup]");

  return (
    <div
      data-player-tool
      data-fixed={editing && !onPin ? "" : undefined}
      onPointerDown={(e) => {
        held.current = false;
        cancel();
        if (!onPin || editing || !e.isPrimary || inMenu(e.target)) return;
        const timer = window.setTimeout(() => {
          press.current = null;
          held.current = true;
          navigator.vibrate?.(15);
          onPin();
        }, HOLD_MS);
        press.current = { x: e.clientX, y: e.clientY, timer };
      }}
      onPointerMove={(e) => {
        const from = press.current;
        if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > HOLD_SLOP_PX) cancel();
      }}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onContextMenu={(e) => e.preventDefault()}
      onClickCapture={(e) => {
        // Letting go after a hold also clicks.
        if (!held.current && !editing) return;
        if (!held.current) onPin?.();
        held.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={(e) => {
        if (inMenu(e.target)) return;
        const button = control.current?.querySelector("button");
        if (!button || button.disabled) return;
        if (!button.contains(e.target as Node)) button.click();
        else onUsed();
      }}
    >
      <div ref={control} data-player-tool-control dir="ltr">
        {children}
      </div>
      {pinned && (
        <span data-player-tool-pin>
          <Pin size={11} strokeWidth={2.4} fill="currentColor" aria-hidden />
          <span className="sr-only">{t("Pinned")}</span>
        </span>
      )}
      <span aria-hidden data-player-tool-label>
        {label}
      </span>
    </div>
  );
}
