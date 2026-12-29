import { useEffect } from "react";
import { findHotkeyMatch, shouldHandleGlobalKeyboardEvent } from "@/lib/hotkeys";
import { isBigPictureActive } from "@/lib/big-picture";
import { useActiveKid } from "@/lib/profiles";
import { useSearchActions } from "@/lib/search-context";
import { useSettings } from "@/lib/settings";

export function SearchHotkey() {
  const { setOpen } = useSearchActions();
  const { settings } = useSettings();
  const kid = useActiveKid() !== null;
  const hotkeys = settings.hotkeys;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!shouldHandleGlobalKeyboardEvent(e)) return;
      if (findHotkeyMatch(e, hotkeys ?? {}, "Global") !== "globalSearchFocus") return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hotkeys, setOpen]);
  useEffect(() => {
    // "Search on display" of a phone remote. Big Picture has a page of its own for it, and
    // a child's page has no search.
    const onRemote = () => {
      if (!isBigPictureActive() && !kid) setOpen(true);
    };
    window.addEventListener("harbor:open-search", onRemote);
    return () => window.removeEventListener("harbor:open-search", onRemote);
  }, [kid, setOpen]);
  return null;
}
