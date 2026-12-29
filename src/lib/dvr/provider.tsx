import { ensureDesktopNotifyPermission } from "@/lib/calendar";
import { isAndroidTv, usesAndroidMpv } from "@/lib/platform";
import {
  subscribeTransfers,
  transferBeats,
  transfersRunning,
} from "@/lib/download/active-transfers";
import {
  DOWNLOAD_CONTROL,
  pausedNotice,
  pressDownloadControl,
  runningNotice,
  subscribeNotice,
} from "@/lib/download/download-notice";
import { useDownloading } from "@/lib/download/downloads-store";
import { useSettings } from "@/lib/settings";
import { useT } from "@/lib/i18n";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { DvrSession, DvrStartArgs } from "./types";

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

type DvrContextValue = {
  sessions: DvrSession[];
  start: (args: DvrStartArgs) => Promise<string>;
  stop: (id: string) => Promise<void>;
  reveal: (path: string) => Promise<void>;
  defaultDir: () => Promise<string>;
  dismiss: (id: string) => void;
};

const ASKED_KEY = "harbor.download-notice.asked";

/** Android 13 shows no notification without a yes. Asked once, for the first download. */
async function askToNotify(): Promise<boolean> {
  if (isAndroidTv() || localStorage.getItem(ASKED_KEY)) return false;
  localStorage.setItem(ASKED_KEY, "1");
  return ensureDesktopNotifyPermission();
}

const DvrContext = createContext<DvrContextValue | null>(null);

/** On its own, so a download's progress draws nothing else again. */
function AndroidBackground({ recordings }: { recordings: boolean }) {
  const { settings } = useSettings();
  const t = useT();
  const serving =
    settings.androidBackground && (settings.serveWebUi || settings.remoteControlEnabled);
  const recording = settings.androidBackground && recordings;
  // Someone asked for this download, so it goes on without "Run in the background" too.
  const transfers = useSyncExternalStore(subscribeTransfers, transfersRunning, transfersRunning);
  const downloading = useDownloading() || transfers;
  const beats = useSyncExternalStore(subscribeTransfers, transferBeats, transferBeats);
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    if (!usesAndroidMpv() || !downloading || document.visibilityState !== "visible") return;
    void askToNotify().then((yes) => yes && setAllowed(true));
  }, [downloading]);
  const servingText = serving
    ? t(settings.remoteControlEnabled ? "Connect with other devices" : "Harbor in a browser")
    : "";
  const text = [servingText, recording && t("Recording"), downloading && t("Downloading")]
    .filter(Boolean)
    .join(" · ");
  // As text, so the same notice again asks Android for nothing.
  const readNotices = () => JSON.stringify({ download: runningNotice(t), paused: pausedNotice(t) });
  const notices = useSyncExternalStore(subscribeNotice, readNotices, readNotices);
  useEffect(() => {
    if (!usesAndroidMpv()) return;
    const onPress = (event: Event) =>
      void pressDownloadControl((event as CustomEvent<unknown>).detail);
    window.addEventListener(DOWNLOAD_CONTROL, onPress);
    return () => window.removeEventListener(DOWNLOAD_CONTROL, onPress);
  }, []);
  useEffect(() => {
    if (!usesAndroidMpv()) return;
    const sync = () =>
      void invoke("android_system", {
        request: {
          action: "background",
          serving,
          recording,
          downloading,
          text,
          servingText,
          ...JSON.parse(notices),
        },
      }).catch(() => console.warn("Android background service unavailable"));
    sync();
    if (!serving && !recording && !downloading) return;
    // Android can end the service by itself after some hours, and allows it again once Harbor is open.
    const onReturn = () => {
      if (document.visibilityState === "visible") sync();
    };
    document.addEventListener("visibilitychange", onReturn);
    return () => document.removeEventListener("visibilitychange", onReturn);
  }, [serving, recording, downloading, text, servingText, notices, beats, allowed]);
  return null;
}

export function DvrProvider({ children }: { children: ReactNode }) {
  const [sessions, setSessions] = useState<DvrSession[]>([]);
  const [terminal, setTerminal] = useState<DvrSession[]>([]);

  useEffect(() => {
    if (!IS_TAURI) return;
    let cancelled = false;
    invoke<DvrSession[]>("dvr_list")
      .then((list) => {
        if (!cancelled) setSessions(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!IS_TAURI) return;
    const unlisteners: UnlistenFn[] = [];
    listen<DvrSession>("dvr://progress", (e) => {
      setSessions((prev) => {
        const idx = prev.findIndex((s) => s.id === e.payload.id);
        if (idx < 0) return [...prev, e.payload];
        const next = prev.slice();
        next[idx] = e.payload;
        return next;
      });
    })
      .then((u) => unlisteners.push(u))
      .catch(() => {});
    listen<DvrSession>("dvr://done", (e) => {
      setSessions((prev) => prev.filter((s) => s.id !== e.payload.id));
      setTerminal((prev) => [...prev.filter((s) => s.id !== e.payload.id), e.payload]);
    })
      .then((u) => unlisteners.push(u))
      .catch(() => {});
    listen<DvrSession>("dvr://error", (e) => {
      setSessions((prev) => prev.filter((s) => s.id !== e.payload.id));
      setTerminal((prev) => [...prev.filter((s) => s.id !== e.payload.id), e.payload]);
    })
      .then((u) => unlisteners.push(u))
      .catch(() => {});
    return () => {
      unlisteners.forEach((u) => u());
    };
  }, []);

  const start = useCallback(async (args: DvrStartArgs) => {
    return invoke<string>("dvr_start", { args });
  }, []);

  const stop = useCallback(async (id: string) => {
    await invoke("dvr_stop", { id });
  }, []);

  const reveal = useCallback(async (path: string) => {
    await invoke("dvr_reveal", { path });
  }, []);

  const defaultDir = useCallback(async () => {
    return invoke<string>("dvr_default_dir");
  }, []);

  const dismiss = useCallback((id: string) => {
    setTerminal((prev) => prev.filter((s) => s.id !== id));
  }, []);

  const all = [...sessions, ...terminal];

  return (
    <DvrContext.Provider value={{ sessions: all, start, stop, reveal, defaultDir, dismiss }}>
      <AndroidBackground recordings={sessions.length > 0} />
      {children}
    </DvrContext.Provider>
  );
}

export function useDvr(): DvrContextValue {
  const v = useContext(DvrContext);
  if (!v) throw new Error("useDvr must be used within DvrProvider");
  return v;
}
