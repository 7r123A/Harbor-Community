import {
  stoppableTransfers,
  stopTransfers,
  subscribeTransfers,
  transfersRunning,
} from "./active-transfers";
import {
  downloadsSnapshot,
  runDownloadBatch,
  subscribeDownloads,
  type DownloadItem,
} from "./downloads-store";
import { downloadPercent } from "./taskbar-progress";

/** Android's side sends the pressed button of the download notification with this event. */
export const DOWNLOAD_CONTROL = "harbor:download-control";

type Translate = (key: string, vars?: Record<string, string | number>) => string;
export type DownloadNotice = {
  title: string;
  text: string;
  /** Null while no size is known. */
  progress: number | null;
  actions: { id: "pause" | "resume" | "cancel"; label: string }[];
};

/** Paused with the notification's own button. Only these get a notification to resume them. */
let held = new Set<string>();

const running = () => downloadsSnapshot().filter((d) => d.status === "downloading");
const waiting = () => downloadsSnapshot().filter((d) => d.status === "paused" && held.has(d.id));

const name = (d: DownloadItem) =>
  [d.title, d.episode != null && d.subtitle].filter(Boolean).join(" · ");
const percent = (value: number | null) => (value === null ? "" : `${value}%`);
const line = (...parts: string[]) => parts.filter(Boolean).join(" · ");

export function runningNotice(t: Translate): DownloadNotice | null {
  const items = running();
  if (items.length === 0 && !transfersRunning()) return null;
  const progress = downloadPercent(items);
  const actions: DownloadNotice["actions"] = [];
  // A season that still adds episodes would start new ones right after a pause.
  if (items.length > 0 && !transfersRunning() && items.every((d) => d.canPause !== false))
    actions.push({ id: "pause", label: t("Pause") });
  if (items.length > 0 || stoppableTransfers()) actions.push({ id: "cancel", label: t("Cancel") });
  return {
    title:
      items.length === 0
        ? "Harbor"
        : items.length === 1
          ? name(items[0])
          : t("{count} downloading", { count: items.length }),
    text: line(t("Downloading"), percent(progress)),
    progress,
    actions,
  };
}

export function pausedNotice(t: Translate): DownloadNotice | null {
  const items = waiting();
  if (items.length === 0 || running().length > 0) return null;
  const progress = downloadPercent(items);
  return {
    title: items.length === 1 ? name(items[0]) : `${name(items[0])} (${items.length})`,
    text: line(t("Paused"), percent(progress)),
    progress,
    actions: [
      { id: "resume", label: t("Resume") },
      { id: "cancel", label: t("Cancel") },
    ],
  };
}

/** Tells about progress at most once a second: Android drops notifications that change faster. */
export function subscribeNotice(listener: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const later = () => {
    timer ??= setTimeout(() => {
      timer = null;
      listener();
    }, 1000);
  };
  const stops = [subscribeDownloads(later), subscribeTransfers(listener)];
  return () => {
    if (timer) clearTimeout(timer);
    stops.forEach((stop) => stop());
  };
}

export async function pressDownloadControl(id: unknown): Promise<void> {
  const active = running().map((d) => d.id);
  if (id === "pause") {
    // Noted first: the service ends with the last download, and its notification with it.
    held = new Set([...waiting().map((d) => d.id), ...active]);
    await runDownloadBatch(active, "pause");
  } else if (id === "resume") {
    await runDownloadBatch(
      waiting().map((d) => d.id),
      "resume",
    );
  } else if (id === "cancel") {
    stopTransfers();
    await runDownloadBatch([...active, ...waiting().map((d) => d.id)], "cancel");
  }
}
