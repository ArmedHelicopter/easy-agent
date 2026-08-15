/**
 * streamThrottle.ts — streaming-text coalescing, extracted from
 * useAgentSession. SSE chunks can arrive at >100 Hz from fast models, and
 * every setStreamingText forces Ink to repaint the whole frame. We coalesce
 * chunks into a 30ms window (≈33 fps) — fast enough to look live, slow enough
 * to keep the UI usable.
 */

import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";

export interface StreamThrottle {
  /** Append a chunk to the pending buffer, arming the 30ms flush timer. */
  pushText(chunk: string): void;
  /** Drop any pending chunk and disarm the timer (turn end / interrupt). */
  cancelPendingText(): void;
}

export function useStreamThrottle(
  setStreamingText: Dispatch<SetStateAction<string>>,
): StreamThrottle {
  const pendingTextRef = useRef<string>("");
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushPendingText = useCallback(() => {
    flushTimerRef.current = null;
    if (pendingTextRef.current) {
      const chunk = pendingTextRef.current;
      pendingTextRef.current = "";
      setStreamingText((prev) => prev + chunk);
    }
  }, [setStreamingText]);

  const cancelPendingText = useCallback(() => {
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    pendingTextRef.current = "";
  }, []);

  const pushText = useCallback(
    (chunk: string) => {
      pendingTextRef.current += chunk;
      if (!flushTimerRef.current) {
        flushTimerRef.current = setTimeout(flushPendingText, 30);
      }
    },
    [flushPendingText],
  );

  // Always release the timer on unmount so we don't leak across hot reloads.
  useEffect(() => () => cancelPendingText(), [cancelPendingText]);

  return { pushText, cancelPendingText };
}
