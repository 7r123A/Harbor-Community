import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSettings } from "@/lib/settings";
import { useT } from "@/lib/i18n";
import {
  usePlaybackPositionGated,
  usePlaybackBufferedGated,
  usePlaybackDownloadedGated,
  usePlaybackFullyCachedGated,
  setSeekHovering,
} from "@/lib/player/playback-clock";
import { BUFFER_PAD_SEC, useTrickplayState } from "@/lib/trickplay";
import { useJumpMarksVisible } from "@/lib/player/jump-marks";
import { useSeekrState } from "@/lib/seekr";
import { useSkipSegmentsView } from "@/lib/skip-intro/segment-store";
import { ChapterLabel, ThumbPreview } from "@/components/player/thumb-preview";
import { SeekBarVisual } from "./seek-bar-visual";
import { useSeekDrag } from "./use-seek-drag";
import { useHoverExitGuard } from "./use-hover-exit-guard";
import { fmtTime } from "./transport-utils";
import type { Chapter } from "@/lib/player/bridge";

const PENDING_MAX_MS = 2500;

// This bar is the mouse-era scrubber and it stays that way. The ten-foot
// scrubber is views/big-picture/player/bp-player-scrub.tsx, which lives inside
// the Big Picture focus root and steps through setBpPlayerKeyHandler. A D-pad
// engine here would be unreachable: bp-focus-core only scans [data-bp-root],
// and this element is never inside one.
export function SeekBar({
  durationSec,
  onSeek,
  active,
  chapters = [],
}: {
  durationSec: number;
  onSeek: (s: number) => void;
  active: boolean;
  chapters?: Chapter[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [overDot, setOverDot] = useState(false);
  const pendingAtRef = useRef<number | null>(null);
  const positionRef = useRef(0);
  const { settings } = useSettings();
  const baseDot = Math.min(Math.max(settings.seekDotSize ?? 16, 8), 200);
  const { active: trickplayActive, bufferedOnly } = useTrickplayState();
  const { status: seekrStatus } = useSeekrState();
  const previewActive = trickplayActive || seekrStatus === "active";
  const jumpMarks = useJumpMarksVisible();
  const position = usePlaybackPositionGated(active || jumpMarks);
  const buffered = usePlaybackBufferedGated(active);
  const downloaded = usePlaybackDownloadedGated(active);
  const fullyCached = usePlaybackFullyCachedGated(active);
  const dur = durationSec || 1;
  const fromEvent = (clientX: number): number => {
    const r = ref.current?.getBoundingClientRect();
    if (!r?.width) return 0;
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * dur;
  };
  const onLeave = useCallback(() => {
    setHover(null);
    setOverDot(false);
  }, []);
  const commitSeek = (time: number) => {
    setPending(time);
    pendingAtRef.current = Date.now();
    onSeek(time);
  };
  const { scrub, handlers } = useSeekDrag(fromEvent, commitSeek, {
    start: () => {
      setPending(null);
      pendingAtRef.current = null;
    },
    hover: (x, time) => {
      setHover(time);
      const r = ref.current?.getBoundingClientRect();
      if (r?.width)
        setOverDot(Math.abs(x - r.left - (positionRef.current / dur) * r.width) <= baseDot / 2 + 8);
    },
    leave: onLeave,
  });
  const value = scrub ?? pending ?? position;
  const pct = Math.max(0, Math.min(1, value / dur)) * 100;
  const cacheFill = Math.max(0, Math.min(1, (position + buffered) / dur));
  const bufferedPct = useMemo(
    () =>
      fullyCached || settings.seekBarFill === false ? 0 : Math.max(cacheFill, downloaded) * 100,
    [fullyCached, settings.seekBarFill, cacheFill, downloaded],
  );
  const t = useT();
  const showChapters = settings.seekBarChapters !== false && durationSec > 0;
  const orderedChapters = useMemo(
    () =>
      showChapters
        ? chapters
            .filter((chapter) => Number.isFinite(chapter.startSec))
            .sort((a, b) => a.startSec - b.startSec)
        : [],
    [chapters, showChapters],
  );
  const chapterMarks = useMemo(
    () =>
      orderedChapters
        .filter((chapter) => chapter.startSec > 0 && chapter.startSec < durationSec)
        .map((chapter) => (chapter.startSec / durationSec) * 100),
    [orderedChapters, durationSec],
  );
  // No boundary on the bar means no chapter worth naming on hover either.
  const hoverChapterIndex =
    hover == null || chapterMarks.length === 0
      ? -1
      : orderedChapters.reduce(
          (found, chapter, index) => (chapter.startSec <= hover ? index : found),
          -1,
        );
  const hoverChapter =
    hoverChapterIndex < 0
      ? null
      : orderedChapters[hoverChapterIndex].title ||
        t("Chapter {chapter}", { chapter: hoverChapterIndex + 1 });
  const skipSegments = useSkipSegmentsView();
  const segmentSpans = useMemo(
    () =>
      skipSegments
        .filter((s) => s.endSec > s.startSec && durationSec > 0)
        .map((s) => ({
          startPct: Math.max(0, Math.min(100, (s.startSec / dur) * 100)),
          endPct: Math.max(0, Math.min(100, (s.endSec / dur) * 100)),
          color: s.kind === "ad" ? "rgba(239,68,68,0.9)" : undefined,
        })),
    [skipSegments, durationSec, dur],
  );

  useEffect(() => {
    setSeekHovering(hover != null || scrub != null);
  }, [hover, scrub]);
  useEffect(() => () => setSeekHovering(false), []);
  useEffect(() => {
    positionRef.current = position;
  }, [position]);
  useEffect(() => {
    if (pending == null) return;
    let frameId: number;
    const check = () => {
      if (
        Math.abs(positionRef.current - pending) < 0.75 ||
        Date.now() - (pendingAtRef.current ?? 0) >= PENDING_MAX_MS
      ) {
        setPending(null);
        pendingAtRef.current = null;
      } else {
        frameId = requestAnimationFrame(check);
      }
    };
    frameId = requestAnimationFrame(check);
    return () => cancelAnimationFrame(frameId);
  }, [pending]);

  const hoverGuardRef = useRef(false);
  hoverGuardRef.current = hover != null && scrub == null;
  useHoverExitGuard(ref, hoverGuardRef, onLeave);
  return (
    <div dir="ltr" className="pointer-events-auto group/seek relative h-12">
      <div
        ref={ref}
        data-player-seekbar
        {...handlers}
        onClick={(e) => {
          if (!e.isTrusted) commitSeek(fromEvent(e.clientX));
        }}
        className="absolute inset-0 flex cursor-pointer items-center"
      >
        <SeekBarVisual
          settings={settings}
          pct={pct}
          bufferedPct={bufferedPct}
          scrubbing={scrub != null}
          hovered={hover != null}
          segments={segmentSpans}
          marks={chapterMarks}
        />
        {jumpMarks && hover == null && durationSec > 0 && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-[calc(100%+2px)]"
          >
            {Array.from({ length: 10 }, (_, d) => {
              const lit = d === Math.min(9, Math.round((position / dur) * 10));
              return (
                <span
                  key={d}
                  className="absolute bottom-0 flex -translate-x-1/2 flex-col items-center gap-0.5"
                  style={{ left: `${d * 10}%` }}
                >
                  <kbd
                    className={`inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border px-1 font-sans text-[11px] font-semibold leading-none shadow-[0_2px_8px_rgba(0,0,0,0.6)] ${
                      lit
                        ? "border-accent bg-accent text-black"
                        : "border-white/20 bg-black/75 text-white/90"
                    }`}
                  >
                    {d}
                  </kbd>
                  <span
                    className={`h-2.5 w-0.5 rounded-full ${lit ? "bg-accent" : "bg-white/70"}`}
                  />
                </span>
              );
            })}
          </div>
        )}
        {hover != null &&
          !(overDot && scrub == null) &&
          (previewActive ? (
            <ThumbPreview
              time={hover}
              dur={dur}
              canFetch={!bufferedOnly || hover <= position + Math.max(0, buffered - BUFFER_PAD_SEC)}
              chapter={hoverChapter}
            />
          ) : (
            <div
              className="pointer-events-none absolute -top-9 flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-md border border-white/10 bg-black/90 px-2 py-1 font-mono text-[12px] font-semibold tabular-nums text-white shadow-lg backdrop-blur-md"
              style={{ left: `${(hover / dur) * 100}%` }}
            >
              {hoverChapter && <ChapterLabel title={hoverChapter} />}
              {fmtTime(hover)}
            </div>
          ))}
      </div>
    </div>
  );
}
