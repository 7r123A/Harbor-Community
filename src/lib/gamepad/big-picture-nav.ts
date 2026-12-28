import { getBigPictureState, isBigPictureActive, resetBigPictureToHome } from "@/lib/big-picture";
import { pressBigPictureKey } from "@/lib/remote/inject-host-nav";
import type { NavAction } from "./mapping";

// The keys use-bp-focus listens for. "jump" is BP_NAV_JUMP, which Big Picture keeps free for X.
const KEY: Record<Exclude<NavAction, "home">, string> = {
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  select: "Enter",
  back: "Escape",
  prevTab: "PageUp",
  nextTab: "PageDown",
  options: "ContextMenu",
  jump: "Home",
};

/** Big Picture itself, or its player, which hides the page behind it. */
const SURFACE = "[data-bp-root],[data-bp-player-surface]";
const TAKES_KEYS = '[data-bp-root]:not([aria-hidden="true"]),[data-bp-player-surface]';

/** A window of the desktop look above Big Picture, such as the one asking before leaving a film. */
function standardWindowOnTop(): boolean {
  return [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].some((el) => {
    if (el.closest(`${SURFACE},[data-bp-overlay]`)) return false;
    const { left, top, width, height } = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  });
}

/**
 * Hands a pad's press to Big Picture as the key its remote sends. Big Picture keeps a highlight of
 * its own and only its key handler moves it: focusing its cards from outside leaves the highlight
 * where it was, and Select then opens something the user never saw chosen.
 *
 * False when Big Picture is not what the user is looking at.
 */
export function navigateBigPicture(action: NavAction, repeat: boolean): boolean {
  if (!isBigPictureActive() || !document.querySelector(TAKES_KEYS) || standardWindowOnTop())
    return false;
  if (action !== "home") {
    pressBigPictureKey(KEY[action], repeat);
    return true;
  }
  // An open panel owns the pad until it is closed. On Home itself there is only the bar to go to.
  if (document.querySelector("[data-bp-dialog],[data-bp-overlay]")) return true;
  if (getBigPictureState().stack.length > 1) resetBigPictureToHome();
  else pressBigPictureKey(KEY.jump);
  return true;
}
