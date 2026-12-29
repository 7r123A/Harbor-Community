import { useEffect } from "react";
import { emitListToast } from "@/components/lists/list-toast";
import { findHotkeyMatch, shouldHandleGlobalKeyboardEvent } from "@/lib/hotkeys";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { discordCardChoice, discordCardOn, useHarborAuthor } from "./account-link";

/** Shortcuts that turn Discord Rich Presence, or one of its activities, off or on. */
export function useDiscordHotkey(): void {
  const { settings, update } = useSettings();
  const author = useHarborAuthor();
  const t = useT();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!shouldHandleGlobalKeyboardEvent(e) || e.repeat) return;
      const match = findHotkeyMatch(e, settings.hotkeys ?? {}, "Discord Rich Presence");
      if (!match) return;
      e.preventDefault();
      const state = (on: boolean) => `${on ? t("On") : t("Off")}`;
      if (match === "discordPresence") {
        const on = !discordCardOn(settings, author);
        update(discordCardChoice(on));
        emitListToast(`${t("Discord Rich Presence")}: ${state(on)}`);
      } else if (match === "discordPlayback") {
        const on = settings.discordPlaybackPresence === false;
        update({ discordPlaybackPresence: on });
        emitListToast(`${t("Playback presence")}: ${state(on)}`);
      } else if (match === "discordMusic") {
        const on = settings.discordMusicPresence === false;
        update({ discordMusicPresence: on });
        emitListToast(`${t("Music presence")}: ${state(on)}`);
      } else if (match === "discordReading") {
        const on = settings.discordReadingPresence === false;
        update({ discordReadingPresence: on });
        emitListToast(`${t("Reading presence")}: ${state(on)}`);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [author, settings, t, update]);
}
