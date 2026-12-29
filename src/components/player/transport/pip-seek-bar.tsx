import { useRef } from "react";
import { useSeekDrag } from "./use-seek-drag";
import { usePlaybackPosition, usePlaybackBuffered } from "@/lib/player/playback-clock";

export function PipSeekBar({
  durationSec,
  onSeek,
}: {
  durationSec: number;
  onSeek: (s: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const position = usePlaybackPosition();
  const buffered = usePlaybackBuffered();
  const dur = durationSec || 1;
  const fromEvent = (clientX: number): number => {
    const r = ref.current?.getBoundingClientRect();
    if (!r?.width) return 0;
    const x = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    return x * dur;
  };

  const { scrub, handlers } = useSeekDrag(fromEvent, onSeek);
  const value = scrub ?? position;
  const pct = Math.max(0, Math.min(1, value / dur)) * 100;
  const bufferedPct = Math.max(0, Math.min(1, (position + buffered) / dur)) * 100;

  return (
    <div
      dir="ltr"
      data-tauri-drag-region="false"
      className="pointer-events-auto group/pipseek relative h-5"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div
        ref={ref}
        {...handlers}
        onPointerDown={(e) => {
          e.stopPropagation();
          handlers.onPointerDown(e);
        }}
        className="absolute inset-0 flex cursor-pointer items-center"
      >
        <div className="h-[3px] w-full rounded-full bg-white/15 transition-[height] duration-150 group-hover/pipseek:h-[5px]">
          <div className="h-full rounded-full bg-white/28" style={{ width: `${bufferedPct}%` }} />
        </div>
        <div
          className="absolute h-[3px] rounded-full bg-accent transition-[height] duration-150 group-hover/pipseek:h-[5px]"
          style={{ width: `${pct}%`, top: "50%", transform: "translateY(-50%)" }}
        />
        <div
          className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent opacity-0 shadow-[0_0_0_3px_rgba(0,0,0,0.45)] transition-[opacity,width,height] duration-150 group-hover/pipseek:opacity-100"
          style={{
            left: `${pct}%`,
            width: scrub != null ? 12 : 10,
            height: scrub != null ? 12 : 10,
          }}
        />
      </div>
    </div>
  );
}
