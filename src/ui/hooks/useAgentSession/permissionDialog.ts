/**
 * permissionDialog.ts — the interrupt / permission / question dialog handlers
 * extracted from useAgentSession. These three callbacks share the resolver
 * refs and the engine, and are the only place that clears a pending permission
 * or AskUserQuestion prompt. Behavior is unchanged from the pre-split hook.
 */

import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { QueryEngine } from "../../../core/queryEngine.js";
import type { PermissionDecision, PermissionRuleSet } from "../../../permissions/permissions.js";
import type {
  UserQuestionRequest,
  UserQuestionResponse,
} from "../../../tools/Tool.js";
import type { PermissionPromptState, SystemNotice } from "../../types.js";

export interface PermissionDialogParams {
  engineRef: MutableRefObject<QueryEngine | null>;
  permissionResolverRef: MutableRefObject<((decision: PermissionDecision) => void) | null>;
  questionResolverRef: MutableRefObject<((response: UserQuestionResponse | null) => void) | null>;
  pendingClearContextRef: MutableRefObject<boolean>;
  pendingFeedbackRef: MutableRefObject<string | null>;
  sessionRulesRef: MutableRefObject<PermissionRuleSet>;
  setPermissionPrompt: Dispatch<SetStateAction<PermissionPromptState | null>>;
  setQuestionPrompt: Dispatch<SetStateAction<UserQuestionRequest | null>>;
  setSystemNotice: Dispatch<SetStateAction<SystemNotice | null>>;
  setSpinnerLabel: Dispatch<SetStateAction<string>>;
  setIsLoading: Dispatch<SetStateAction<boolean>>;
  setStreamingText: Dispatch<SetStateAction<string>>;
  cancelPendingText(): void;
}

export interface PermissionDialog {
  interrupt(): boolean;
  resolvePermission(decision: PermissionDecision, feedback?: string): boolean;
  resolveQuestion(response: UserQuestionResponse | null): boolean;
}

export function usePermissionDialog({
  engineRef,
  permissionResolverRef,
  questionResolverRef,
  pendingClearContextRef,
  pendingFeedbackRef,
  sessionRulesRef,
  setPermissionPrompt,
  setQuestionPrompt,
  setSystemNotice,
  setSpinnerLabel,
  setIsLoading,
  setStreamingText,
  cancelPendingText,
}: PermissionDialogParams): PermissionDialog {
  const interrupt = useCallback((): boolean => {
    if (permissionResolverRef.current) {
      permissionResolverRef.current("deny");
      permissionResolverRef.current = null;
      setPermissionPrompt(null);
      setSystemNotice({
        tone: "info",
        title: "Permission request cancelled",
        body: "Use /exit, /quit, /bye, or Ctrl+D to exit.",
      });
      return true;
    }

    // An in-flight AskUserQuestion → cancel it (the tool gets a null answer).
    if (questionResolverRef.current) {
      questionResolverRef.current(null);
      questionResolverRef.current = null;
      setQuestionPrompt(null);
      setSystemNotice({
        tone: "info",
        title: "Question cancelled",
        body: "Use /exit, /quit, /bye, or Ctrl+D to exit.",
      });
      return true;
    }

    if (!engineRef.current?.interrupt()) {
      setSystemNotice({
        tone: "info",
        title: "Nothing to interrupt",
        body: "Use /exit, /quit, /bye, or Ctrl+D to exit.",
      });
      return true;
    }

    setIsLoading(false);
    cancelPendingText();
    setStreamingText("");
    setSystemNotice({
      tone: "info",
      title: "Interrupted",
      body: "Use /exit, /quit, /bye, or Ctrl+D to exit.",
    });
    return true;
    // Setters and refs below are stable across renders; cancelPendingText is
    // memoized in useStreamThrottle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cancelPendingText]);

  const resolvePermission = useCallback(
    (decision: PermissionDecision, feedback?: string): boolean => {
      if (!permissionResolverRef.current) return false;

      const autoAcceptRules = ["Write", "Edit", "Bash(npm *)", "Bash(npx *)"];

      if (decision === "allow_clear_context") {
        pendingClearContextRef.current = true;
        sessionRulesRef.current.allow.push(...autoAcceptRules);
        permissionResolverRef.current("allow_once");
        // Abort the loop immediately after ExitPlanMode runs,
        // so the model doesn't start implementing in the same loop.
        // The clear-context flow will submit a fresh "Implement" message.
        engineRef.current?.interrupt();
      } else if (decision === "allow_accept_edits") {
        sessionRulesRef.current.allow.push(...autoAcceptRules);
        permissionResolverRef.current("allow_once");
      } else if (decision === "deny" && feedback) {
        pendingFeedbackRef.current = feedback;
        permissionResolverRef.current("deny");
      } else {
        permissionResolverRef.current(decision);
      }

      permissionResolverRef.current = null;
      setPermissionPrompt(null);

      if (decision === "deny" && feedback) {
        setSystemNotice({
          tone: "info",
          title: "Plan rejected with feedback",
          body: `Feedback: ${feedback}`,
        });
      } else if (decision === "deny") {
        setSystemNotice({ tone: "error", title: "Permission denied", body: "Permission denied." });
      } else if (decision === "allow_clear_context") {
        setSystemNotice({
          tone: "info",
          title: "Plan approved",
          body: "Plan approved. Edits auto-accepted. Context will be cleared for implementation.",
        });
      } else if (decision === "allow_accept_edits") {
        setSystemNotice({
          tone: "info",
          title: "Plan approved",
          body: "Plan approved. Edits auto-accepted. Continuing with current context.",
        });
      }
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Resolve the in-flight AskUserQuestion with the user's selections (or null
  // to cancel). Mirrors resolvePermission — clears the dialog and hands the
  // answers back to the awaiting tool call.
  const resolveQuestion = useCallback(
    (response: UserQuestionResponse | null): boolean => {
      if (!questionResolverRef.current) return false;
      questionResolverRef.current(response);
      questionResolverRef.current = null;
      setQuestionPrompt(null);
      if (response === null) {
        setSpinnerLabel("Thinking");
      }
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return { interrupt, resolvePermission, resolveQuestion };
}
