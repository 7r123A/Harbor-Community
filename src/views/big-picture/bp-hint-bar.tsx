import { buttonLabel } from "@/lib/gamepad/layout";
import type { FaceButton } from "@/lib/gamepad/protocol";
import { usePadButtons, type PadButtons } from "@/lib/gamepad/use-pad-buttons";
import { ButtonGlyph, type GlyphKind } from "@/components/gamepad-button-glyph";
import { isAndroid, isWebTvBuild } from "@/lib/platform";
import { BP_NAV_JUMP } from "./bp-logic";
import { useBpT } from "./bp-i18n";

export type BpAction =
  | "select"
  | "back"
  | "exit"
  | "search"
  | "quick"
  | "type"
  | "clear"
  | "toggle"
  | "phone"
  | "tabs"
  | "nav"
  | "actions"
  | "advance";

// Which button does it, where it sits on the pad. Select and Back move with the pad's maker and
// the user's choice, so their names have to be looked up and never written down here.
function padButton(action: BpAction, pad: PadButtons): FaceButton | null {
  switch (action) {
    case "select":
    case "toggle":
    case "type":
      return pad.select;
    case "back":
    case "exit":
      return pad.back;
    case "search":
    case "quick":
    case "phone":
      return "north";
    case "nav":
      return "west";
    default:
      return null;
  }
}

// Hardware key names, here and in the two maps below, which is why they are not translated. The
// gesture hints stay pure glyphs for the same reason: the word "Hold" belongs in the label, where
// useBpT can reach it.
function padGlyph(
  action: BpAction,
  pad: PadButtons,
): { text: string; art?: GlyphKind } | undefined {
  const ps = pad.layout === "ps";
  if (action === "tabs") {
    const text = `${buttonLabel("lb", pad.layout)} / ${buttonLabel("rb", pad.layout)}`;
    return { text, art: ps ? "bumpers" : undefined };
  }
  if (action === "actions" || action === "advance") return { text: "▼" };
  const button = padButton(action, pad);
  if (!button) return undefined;
  return { text: buttonLabel(button, pad.layout), art: ps ? button : undefined };
}

// A hint with no entry here is dropped on a remote without a pad, so anything
// that describes a remote gesture has to be listed or it is invisible on the
// one device it was written for while still looking right in a browser.
const REMOTE_GLYPH: Partial<Record<BpAction, string>> = {
  select: "OK",
  toggle: "OK",
  type: "OK",
  back: "Back",
  exit: "Back",
  actions: "▼",
  advance: "▼",
};

const KEY_GLYPH: Record<BpAction, string> = {
  select: "Enter",
  toggle: "Enter",
  type: "Enter",
  back: "Esc",
  exit: "Esc",
  search: "Tab",
  quick: "Tab",
  phone: "Tab",
  clear: "Del",
  tabs: "PgUp / PgDn",
  nav: BP_NAV_JUMP.keyGlyph,
  actions: "↓",
  advance: "↓",
};

function useActionLabels(): Record<BpAction, string> {
  const t = useBpT();
  return {
    select: t("Select"),
    toggle: t("Toggle"),
    type: t("Type"),
    phone: t("Phone keyboard"),
    back: t("Back"),
    exit: t("Exit"),
    search: t("Search"),
    quick: t("Quick panel"),
    clear: t("Clear"),
    tabs: t("Switch tab"),
    nav: t("Nav"),
    actions: t("Hold to skip or continue"),
    advance: t("Hold to continue"),
  };
}

export function BpHintBar({
  actions,
  raised,
  jump,
}: {
  actions: BpAction[];
  raised?: boolean;
  /**
   * Advertise the jump-to-nav key. Only the caller knows whether it can work:
   * focusBpTopBar needs a [data-bp-top-bar] inside the same root and refuses
   * outright while any [data-bp-dialog] is open, and the player surface has no
   * top bar at all. Injecting it here unconditionally advertised a dead key on
   * the player and over every dialog the shell does not mark as raised.
   */
  jump?: boolean;
}) {
  const label = useActionLabels();
  const pad = usePadButtons();
  const onTv = isAndroid() || isWebTvBuild();

  // First because the bar is right aligned: a narrow window sheds the leftmost
  // hint, and this is the one that can afford to go.
  const shown: BpAction[] = jump
    ? ["nav", ...actions.filter((a) => a !== "nav")]
    : actions.filter((a) => a !== "nav");

  // A connected pad does not mean an absent keyboard, so an action the pad has
  // no button for still shows the key that does work rather than vanishing.
  const usable = onTv && !pad ? shown.filter((a) => a in REMOTE_GLYPH) : shown;

  const hints = usable.map((a) => {
    const onPad = pad ? padGlyph(a, pad) : undefined;
    const glyph = onPad?.text ?? (onTv && !pad ? REMOTE_GLYPH[a] : undefined) ?? KEY_GLYPH[a];
    return { action: a, glyph, wide: glyph.length > 1, art: onPad?.art };
  });

  return (
    <footer
      data-bp-hint-bar
      className={`pointer-events-none absolute inset-x-0 bottom-0 flex h-[var(--bp-hint-h)] items-center justify-end px-[var(--bp-gutter)] pb-[var(--bp-safe-y,0px)] ${
        raised ? "z-[65]" : "z-30"
      }`}
    >
      <div
        aria-hidden
        className="absolute inset-x-0 bottom-0 h-[180%]"
        style={{ background: "var(--bp-scrim-up)" }}
      />
      <div className="relative flex items-center gap-[clamp(14px,1.6vw,30px)]">
        <span
          aria-hidden
          className="absolute -inset-x-3 -inset-y-1.5 rounded-[var(--bp-r-sm)] bg-[var(--bp-void)] opacity-75"
        />
        {hints.map((h) => (
          <span key={h.action} className="relative flex items-center gap-2.5">
            {h.art ? (
              <span data-bp-hint-chip role="img" aria-label={h.glyph}>
                <ButtonGlyph
                  kind={h.art}
                  pad="ps"
                  imageClassName="h-[clamp(28px,3.2vh,36px)] w-[clamp(28px,3.2vh,36px)]"
                />
              </span>
            ) : (
              <span
                data-bp-hint-chip
                className={`flex h-[clamp(22px,2.5vh,28px)] items-center justify-center bg-[var(--bp-edge-2)] font-semibold text-ink ${
                  h.wide
                    ? "rounded-[var(--bp-r-xs)] px-2.5 text-[clamp(12.5px,1.3vh,16px)]"
                    : "w-[clamp(22px,2.5vh,28px)] rounded-full text-[clamp(13.4px,1.5vh,18px)]"
                }`}
              >
                {h.glyph}
              </span>
            )}
            <span
              data-bp-hint-label
              className="text-[clamp(13.4px,1.5vh,18px)] font-medium text-ink-muted"
            >
              {label[h.action]}
            </span>
          </span>
        ))}
      </div>
    </footer>
  );
}
