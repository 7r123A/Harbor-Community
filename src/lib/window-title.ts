import { getCurrentWindow } from "@tauri-apps/api/window";

const APP = "Harbor";
const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

let applied = "";
let musicTitle = APP;
let videoTitle: string | null = null;

function join(parts: Array<string | null | undefined>): string | null {
  const named = parts.map((part) => part?.trim()).filter(Boolean) as string[];
  return named.length ? named.join(" · ") : null;
}

function apply(): void {
  if (!IS_TAURI) return;
  // Video playback owns the title while it is active; music stays on deck below.
  const next = videoTitle ?? musicTitle;
  if (next === applied) return;
  applied = next;
  void getCurrentWindow()
    .setTitle(next)
    .catch(() => {
      applied = "";
    });
}

export function setMusicWindowTitle(title: string | null, artist: string | null): void {
  musicTitle = join([title, artist]) ?? APP;
  apply();
}

export function setVideoWindowTitle(title: string | null, subtitle?: string | null): void {
  videoTitle = join([title, subtitle]);
  apply();
}
