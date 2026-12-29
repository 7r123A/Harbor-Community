import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";

export function useSeekDrag(
  timeAt: (x: number) => number,
  seek: (time: number) => void,
  options: {
    start?: () => void;
    hover?: (x: number, time: number) => void;
    leave?: () => void;
  } = {},
) {
  const pointer = useRef<number | null>(null);
  const [scrub, setScrub] = useState<number | null>(null);
  const { start, hover, leave } = options;
  const reset = useCallback(() => {
    pointer.current = null;
    setScrub(null);
    leave?.();
  }, [leave]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") reset();
    };
    window.addEventListener("blur", reset);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("blur", reset);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [reset]);

  const cancel = (e: PointerEvent) => {
    if (pointer.current === e.pointerId) reset();
  };
  const handlers = {
    // Pointer capture alone still lets Android take over a drag for scrolling.
    style: { touchAction: "none" },
    onPointerDown(e: PointerEvent) {
      if (e.button !== 0 || pointer.current !== null) return;
      pointer.current = e.pointerId;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // A quick tap may already have ended before the handler runs.
      }
      start?.();
      setScrub(timeAt(e.clientX));
    },
    onPointerMove(e: PointerEvent) {
      if (pointer.current !== null && pointer.current !== e.pointerId) return;
      const time = timeAt(e.clientX);
      if (pointer.current !== null) setScrub(time);
      hover?.(e.clientX, time);
    },
    onPointerUp(e: PointerEvent) {
      if (pointer.current !== e.pointerId) return;
      pointer.current = null;
      setScrub(null);
      if (e.pointerType === "touch") leave?.();
      // WebView may coalesce the last move. Release is the final position.
      seek(timeAt(e.clientX));
    },
    onPointerCancel: cancel,
    onLostPointerCapture: cancel,
    onPointerLeave: leave,
  };
  return { scrub, handlers };
}
