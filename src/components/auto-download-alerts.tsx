import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useAutoDownload } from "@/lib/auto-download";
import { episodeAlerts } from "@/lib/auto-download/alerts";
import { useT } from "@/lib/i18n";
import { isAndroidTv, usesAndroidMpv } from "@/lib/platform";
import { useSettings } from "@/lib/settings";

/**
 * Android stops the page soon after Harbor leaves the screen, and does not let an app start a
 * download from there. So the phone wakes only to say that an episode is out; opening Harbor
 * downloads it.
 */
export function AutoDownloadAlerts() {
  const { settings } = useSettings();
  const t = useT();
  const series = useAutoDownload();
  const enabled = settings.androidBackground;
  const events = enabled
    ? episodeAlerts(series, t("A new episode is out. Open Harbor to download it."))
    : [];
  // The list changes with every check, the alerts rarely do.
  const request = JSON.stringify({ action: "alarms", group: "downloads", enabled, events });

  useEffect(() => {
    // The TV build has the native player too, but nobody reads notifications there.
    if (!usesAndroidMpv() || isAndroidTv()) return;
    void invoke("android_system", { request: JSON.parse(request) }).catch(() =>
      console.warn("Android auto-download alerts unavailable"),
    );
  }, [request]);

  return null;
}
