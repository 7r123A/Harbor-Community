import {
  bytesCame,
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
  actions: { id: "pause" | "resume" | "cancel" | "cancel-paused"; label: string }[];
};

/** Paused with the notification's own button. Only these get a notification to resume them. */
const held = new Set<string>();
/** Being paused right now, one after the other. Until its turn a download still counts as running. */
const pausing = new Set<string>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

/** A download that runs again or has ended is no longer paused from here. */
function letGo(): void {
  if (held.size === 0) return;
  const status = new Map(downloadsSnapshot().map((d) => [d.id, d.status]));
  for (const id of held) if (status.get(id) !== "paused" && !pausing.has(id)) held.delete(id);
}

/** Canceling cannot be undone, so the button asks for a second tap within this time. */
const CONFIRM_MS = 5000;
let armed: { what: string; timer: ReturnType<typeof setTimeout> } | null = null;

function disarm(): void {
  if (armed) clearTimeout(armed.timer);
  armed = null;
}

/** False for the first tap. What the button would cancel must still be the same at the second. */
function confirmed(what: string): boolean {
  const again = armed?.what === what;
  disarm();
  if (!again)
    armed = {
      what,
      timer: setTimeout(() => {
        armed = null;
        changed();
      }, CONFIRM_MS),
    };
  changed();
  return again;
}

const cancelLabel = (t: Translate, what: string) =>
  t(armed?.what === what ? "Confirm cancellation" : "Cancel");
const listed = (which: string, items: DownloadItem[]) =>
  [which, ...items.map((d) => d.id).sort()].join(" ");

const running = () => downloadsSnapshot().filter((d) => d.status === "downloading");
const waiting = () => downloadsSnapshot().filter((d) => d.status === "paused" && held.has(d.id));

const canPause = (d: DownloadItem) => d.canPause !== false;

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
  if (!transfersRunning() && items.some(canPause)) actions.push({ id: "pause", label: t("Pause") });
  if (items.length > 0 || stoppableTransfers())
    actions.push({ id: "cancel", label: cancelLabel(t, listed("running", items)) });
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
      { id: "cancel-paused", label: cancelLabel(t, listed("paused", items)) },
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
  listeners.add(listener);
  const stops = [
    subscribeDownloads(() => {
      letGo();
      // The list changes with every piece that comes in, and not while a download hangs.
      if (running().length > 0) bytesCame();
      later();
    }),
    subscribeTransfers(listener),
    () => listeners.delete(listener),
  ];
  return () => {
    disarm();
    if (timer) clearTimeout(timer);
    stops.forEach((stop) => stop());
  };
}

const ids = (items: DownloadItem[]) => items.map((d) => d.id);

export async function pressDownloadControl(id: unknown): Promise<void> {
  if (id === "pause") {
    // Noted first: the service ends with the last download, and its notification with it.
    // One that cannot pause goes on, and the notification then names only that one.
    const active = ids(running().filter(canPause));
    for (const each of active) {
      pausing.add(each);
      held.add(each);
    }
    await runDownloadBatch(active, "pause");
    for (const each of active) pausing.delete(each);
    letGo();
    changed();
  } else if (id === "resume") {
    await runDownloadBatch(ids(waiting()), "resume");
  } else if (id === "cancel") {
    const items = running();
    if (!confirmed(listed("running", items))) return;
    stopTransfers();
    await runDownloadBatch(ids(items), "cancel");
  } else if (id === "cancel-paused") {
    const items = waiting();
    if (!confirmed(listed("paused", items))) return;
    await runDownloadBatch(ids(items), "cancel");
  } else if (id === "dismiss") {
    // Swiped away: it stays paused, and Harbor lists it.
    for (const each of ids(waiting())) held.delete(each);
    changed();
  }
}
