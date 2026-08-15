/**
 * queue.ts — prompt history + the run-time submit queue, extracted from
 * usePromptInput. Owns the history ring, `handleSubmit` (which splices pasted
 * blobs back in and either sends or parks the message), and the idle drain
 * that auto-sends parked messages one turn at a time (strict FIFO).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";

export interface QueueApi {
  queued: string[];
  handleSubmit: (rawText: string) => void;
  onHistoryPrev: (current: string) => string | null;
  onHistoryNext: (current: string) => string | null;
  /** Set to `textInput.clear` after useTextInput is created (see usePromptInput). */
  clearInputRef: MutableRefObject<(() => void) | null>;
}

export function useQueue(params: {
  onSubmit: (text: string) => Promise<unknown> | unknown;
  expandPastes: (text: string) => string;
  pasteMapRef: MutableRefObject<Map<number, string>>;
  isLoading: boolean;
}): QueueApi {
  const { onSubmit, expandPastes, pasteMapRef, isLoading } = params;

  // Prompt history: submitted entries oldest→newest. `historyPos` walks the
  // list (== length means "current draft"); `draft` preserves the in-progress
  // line so ↓ back past the newest entry restores what the user was typing.
  const historyRef = useRef<string[]>([]);
  const historyPosRef = useRef<number>(0);
  const draftRef = useRef<string>("");

  // Run-time input queue: while a turn is running the user can keep typing and
  // hit Enter; the message is parked here and auto-sent when the turn ends.
  const [queued, setQueued] = useState<string[]>([]);
  const isLoadingRef = useRef(isLoading);
  isLoadingRef.current = isLoading;

  // `handleSubmit` clears the line editor, which is created *after* this hook
  // in usePromptInput (useTextInput needs handleSubmit as its onSubmit). We
  // bridge that ordering with a ref the parent assigns once textInput exists.
  const clearInputRef = useRef<(() => void) | null>(null);

  const handleSubmit = useCallback(
    (rawText: string) => {
      // Splice any pasted blobs back in before the message leaves the editor.
      const text = expandPastes(rawText);
      pasteMapRef.current.clear();
      const trimmed = text.trim();
      if (!trimmed && isLoadingRef.current) {
        // Don't queue empty lines.
        clearInputRef.current?.();
        return;
      }
      if (trimmed) {
        const hist = historyRef.current;
        if (hist[hist.length - 1] !== text) hist.push(text);
      }
      historyPosRef.current = historyRef.current.length;
      draftRef.current = "";
      clearInputRef.current?.();
      if (isLoadingRef.current) {
        // A turn is in flight — park the message; the drain effect sends it.
        setQueued((q) => [...q, text]);
        return;
      }
      void onSubmit(text);
    },
    [onSubmit, expandPastes, pasteMapRef],
  );

  // Drain the queue when the turn ends. Submitting one message starts a new
  // turn (isLoading flips back true), so the next queued item waits for the
  // following idle edge — strict FIFO, one per turn.
  const prevLoadingRef = useRef(isLoading);
  useEffect(() => {
    if (prevLoadingRef.current && !isLoading && queued.length > 0) {
      const [next, ...rest] = queued;
      setQueued(rest);
      if (next !== undefined) void onSubmit(next);
    }
    prevLoadingRef.current = isLoading;
  }, [isLoading, queued, onSubmit]);

  const onHistoryPrev = useCallback((current: string): string | null => {
    const hist = historyRef.current;
    if (hist.length === 0) return null;
    if (historyPosRef.current === hist.length) draftRef.current = current;
    if (historyPosRef.current === 0) return null;
    historyPosRef.current -= 1;
    return hist[historyPosRef.current] ?? null;
  }, []);

  const onHistoryNext = useCallback((_current: string): string | null => {
    const hist = historyRef.current;
    if (historyPosRef.current >= hist.length) return null;
    historyPosRef.current += 1;
    if (historyPosRef.current === hist.length) return draftRef.current;
    return hist[historyPosRef.current] ?? null;
  }, []);

  return { queued, handleSubmit, onHistoryPrev, onHistoryNext, clearInputRef };
}
