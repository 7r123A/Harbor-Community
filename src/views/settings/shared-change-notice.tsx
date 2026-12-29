import { useCallback, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { emitActionToast } from "@/components/lists/list-toast";
import { useT } from "@/lib/i18n";
import { syncEnabled } from "@/lib/profile-sync/preference";
import { getSyncStatus } from "@/lib/profile-sync/status";
import { SettingsChangeProvider, useSettings, type Settings } from "@/lib/settings";
import { copySources } from "@/lib/settings-sync/copy-platform";
import { syncPlatform } from "@/lib/settings-sync/platform";
import { SETTING_SCOPES } from "@/lib/settings-sync/scopes";

type Key = keyof Settings;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Whether a change made here reaches another kind of device on the account. */
const reachesOthers = () =>
  syncPlatform() === "phone" && syncEnabled() && getSyncStatus().armed && copySources().length > 0;

/**
 * Around the settings page: a phone that changes a setting all devices share says so, with an undo.
 * Only what is changed on the page comes through here, not what account sync brings.
 */
export function SharedChangeNotice({ children }: { children: ReactNode }) {
  const { settings, update, toggleStreaming } = useSettings();
  const t = useT();
  const now = useRef(settings);
  useLayoutEffect(() => {
    now.current = settings;
  }, [settings]);

  const notice = useCallback(
    (patch: Partial<Settings>) => {
      const before = now.current;
      const keys = (Object.keys(patch) as Key[]).filter((key) => !same(patch[key], before[key]));
      if (!keys.some((key) => SETTING_SCOPES[key] === "shared") || !reachesOthers()) return;
      emitActionToast(t("This changes all your devices"), t("Undo"), () => {
        // Another device may have changed one of them since, and that is newer.
        const mine = keys.filter((key) => same(now.current[key], patch[key]));
        update(Object.fromEntries(mine.map((key) => [key, before[key]])));
      });
    },
    [t, update],
  );

  const through = useMemo(
    () => ({
      update: (patch: Partial<Settings>) => {
        notice(patch);
        update(patch);
      },
      toggleStreaming: (service: keyof Settings["streaming"]) => {
        const { streaming } = now.current;
        notice({ streaming: { ...streaming, [service]: !streaming[service] } });
        toggleStreaming(service);
      },
    }),
    [notice, toggleStreaming, update],
  );

  return <SettingsChangeProvider through={through}>{children}</SettingsChangeProvider>;
}
