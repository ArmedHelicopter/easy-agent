/**
 * notifications.ts — Stage 20 idle auto-resume, extracted from useAgentSession.
 *
 * Source-aligned with `useQueueProcessor` + `processQueueIfReady`
 * (claude-code-source-code/src/hooks/useQueueProcessor.ts:33-61): when the
 * parent loop is idle and the notification queue is non-empty, we synthesise a
 * submit so the model can react to a finished background sub-agent without the
 * user having to type.
 */

import { useEffect, type MutableRefObject } from "react";
import type { PermissionPromptState } from "../../types.js";
import {
  pendingNotificationCount,
  subscribePendingNotifications,
} from "../../../state/notificationStore.js";

export interface NotificationAutoResumeParams {
  isLoading: boolean;
  permissionPrompt: PermissionPromptState | null;
  isLoadingRef: MutableRefObject<boolean>;
  permissionPromptRef: MutableRefObject<PermissionPromptState | null>;
  submitRef: MutableRefObject<((text: string) => Promise<{ handled: boolean }>) | null>;
}

export function useNotificationAutoResume({
  isLoading,
  permissionPrompt,
  isLoadingRef,
  permissionPromptRef,
  submitRef,
}: NotificationAutoResumeParams): void {
  // Keep the auto-trigger refs in sync with current state. The
  // subscribePendingNotifications listener (set up once on mount) reads these
  // synchronously to decide whether the engine is idle.
  useEffect(() => {
    isLoadingRef.current = isLoading;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading]);
  useEffect(() => {
    permissionPromptRef.current = permissionPrompt;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [permissionPrompt]);

  // A subtle detail: when a notification arrives WHILE a turn is active, the
  // listener's `isLoadingRef` check skips. The retry happens via the second
  // effect below (depends on isLoading) — when the turn ends, isLoading flips
  // false; if the queue still has entries, we kick off another auto-trigger.
  useEffect(() => {
    const unsubscribe = subscribePendingNotifications(() => {
      // Defer to a microtask so multiple back-to-back enqueues (e.g. two
      // background agents finishing in the same tick) only trigger one
      // auto-resume — the deferred handler sees the full queue and
      // submitInternal drains it all at once.
      queueMicrotask(() => {
        if (isLoadingRef.current) return;
        if (permissionPromptRef.current) return;
        if (pendingNotificationCount() === 0) return;
        const fn = submitRef.current;
        if (!fn) return;
        void fn("");
      });
    });
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Retry-on-idle: if a notification was enqueued while we were busy, the
  // listener above bailed out. As soon as we transition back to idle, sweep
  // the queue. (No-op when queue is empty.)
  useEffect(() => {
    if (isLoading) return;
    if (permissionPrompt) return;
    if (pendingNotificationCount() === 0) return;
    const fn = submitRef.current;
    if (!fn) return;
    void fn("");
  }, [isLoading, permissionPrompt, submitRef]);
}
