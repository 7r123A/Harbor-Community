import { useState } from "react";
import { ensureDesktopNotifyPermission } from "@/lib/calendar";
import { useT } from "@/lib/i18n";
import { isAndroidTv, usesAndroidMpv } from "@/lib/platform";
import { useSettings } from "@/lib/settings";
import { Switch } from "@/views/settings/plugins-panel/bits";

/** The same setting as "Run in the background", where people set up auto-download. */
export function AutoDownloadAlertSwitch() {
  const t = useT();
  const { settings, update } = useSettings();
  const [denied, setDenied] = useState(false);
  if (!usesAndroidMpv() || isAndroidTv()) return null;

  const label = t("Tell me when an episode is out");
  const change = async (on: boolean) => {
    const granted = !on || (await ensureDesktopNotifyPermission());
    setDenied(!granted);
    if (granted) update({ androidBackground: on });
  };
  return (
    <div className="flex items-center justify-between gap-4 px-6 pb-4">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[13.5px] font-medium text-ink">{label}</span>
        <span className="text-[12px] leading-snug text-ink-muted">
          {denied
            ? t("Allow notifications")
            : `${t("Run in the background")}: ${t("Remote access, recording and alerts")}`}
        </span>
      </div>
      <Switch value={settings.androidBackground} label={label} onChange={(on) => void change(on)} />
    </div>
  );
}
