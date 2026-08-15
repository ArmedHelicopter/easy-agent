import { useCallback, useEffect, useRef, useState } from "react";
import { useStdout } from "ink";
import type { MessageParam } from "@anthropic-ai/sdk/resources/messages.js";
import { QueryEngine } from "../../core/queryEngine.js";
import type {
  ResumeSessionInfo,
  DiffViewData,
  MemoryPickerItem,
  PermissionsViewData,
  PluginMutation,
  PluginViewData,
} from "../../core/queryEngine.js";
import type { SettingSource } from "../../config/sources.js";
import type { PluginInstallPreview } from "../../plugins/install.js";
import { appendTranscriptEntry, createSessionId } from "../../session/storage.js";
import {
  type PermissionDecision,
  type PermissionMode,
  type PermissionRuleSet,
  type PermissionSettings,
} from "../../permissions/permissions.js";
import type { UserQuestionRequest, UserQuestionResponse } from "../../tools/Tool.js";
import { readPlan } from "../../context/plans.js";
import type { PermissionPromptState, SystemNotice, ToolCallInfo, UsageSummary } from "../types.js";
import { classifyUserInput } from "./useAgentSession/inputClassification.js";
import { useStreamThrottle } from "./useAgentSession/streamThrottle.js";
import { useStoreBridges } from "./useAgentSession/storeBridges.js";
import { useSessionBootstrap, usePermissionSettingsLoad } from "./useAgentSession/bootstrap.js";
import { usePermissionDialog } from "./useAgentSession/permissionDialog.js";
import { useNotificationAutoResume } from "./useAgentSession/notifications.js";
import { useToolContextBridge } from "./useAgentSession/toolContext.js";
import { runBashCommand } from "./useAgentSession/bashCommand.js";
import { applyEvent, type EventContext } from "./useAgentSession/eventReducer.js";
import { clearTodos } from "../../state/todoStore.js";
import type { TodoItem } from "../../types/todo.js";
import { getAllAsyncAgents, type AsyncAgentEntry } from "../../state/asyncAgentStore.js";
import { pendingNotificationCount } from "../../state/notificationStore.js";
import { getTaskMode, type TaskMode } from "../../state/taskModeStore.js";
import type { Task } from "../../types/task.js";

interface UseAgentSessionOptions {
  model: string;
  onExit: () => void;
  permissionMode?: PermissionMode;
  shouldResume?: boolean;
  resumeSessionId?: string | null;
  /**
   * Stage 33: launch `$EDITOR` on a memory file (`/memory edit <n>`). The UI
   * owns the TTY, so the App provides this; the engine only emits the
   * `open_editor` event with the resolved path. Returns whether the editor ran.
   */
  openEditor?: (filePath: string) => Promise<{ ok: boolean; error?: string }>;
}

interface SubmitResult {
  handled: boolean;
}

export function useAgentSession({
  model,
  onExit,
  permissionMode,
  shouldResume,
  resumeSessionId,
  openEditor,
}: UseAgentSessionOptions) {
  const [messages, setMessages] = useState<MessageParam[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [spinnerLabel, setSpinnerLabel] = useState("Thinking");
  const [streamingText, setStreamingText] = useState("");
  const [toolCalls, setToolCalls] = useState<ToolCallInfo[]>([]);
  const [lastUsage, setLastUsage] = useState<UsageSummary | null>(null);
  const [totalUsage, setTotalUsage] = useState<UsageSummary | null>(null);
  const [systemNotice, setSystemNotice] = useState<SystemNotice | null>(null);
  const [permissionPrompt, setPermissionPrompt] = useState<PermissionPromptState | null>(null);
  const [questionPrompt, setQuestionPrompt] = useState<UserQuestionRequest | null>(null);
  const [permissionSettings, setPermissionSettings] = useState<PermissionSettings | null>(null);
  const [currentModel, setCurrentModel] = useState(model);
  const [activePermissionMode, setActivePermissionMode] = useState<string>(
    permissionMode ?? "default",
  );
  const [todos, setTodosState] = useState<TodoItem[]>([]);
  const [tasks, setTasksState] = useState<Task[]>([]);
  const [taskMode, setTaskModeState] = useState<TaskMode>(getTaskMode());
  // Stage 24.1 — Ctrl+O transcript overlay. Mirrors Claude's
  // `app:toggleTranscript`: the inline conversation stays condensed (one-line
  // `⎿` summaries), and Ctrl+O opens a full-screen, scrollable, verbose
  // transcript rebuilt from the message log — so any past tool call can be
  // expanded retroactively without repainting the <Static> scrollback.
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  // Stage 33 — `/resume` interactive picker + `/diff` colorized panel. Both are
  // live-frame overlays (not <Static>): the picker owns the keyboard while open,
  // the diff panel is dismissed with Esc like any command result.
  const [resumePicker, setResumePicker] = useState<ResumeSessionInfo[] | null>(null);
  const [resumePickerIndex, setResumePickerIndex] = useState(0);
  const [diffView, setDiffView] = useState<DiffViewData | null>(null);
  // Stage 33 — `/memory` picker + `/permissions` manager interactive overlays.
  const [memoryPicker, setMemoryPicker] = useState<MemoryPickerItem[] | null>(null);
  const [memoryPickerIndex, setMemoryPickerIndex] = useState(0);
  const [permissionView, setPermissionView] = useState<PermissionsViewData | null>(null);
  // Stage 35 — `/plugin` interactive manager overlay.
  const [pluginView, setPluginView] = useState<PluginViewData | null>(null);
  // Stage 20: live snapshot of the asyncAgentStore. The footer
  // BackgroundAgentBar component reads this to show running background
  // sub-agents (count + per-agent token / tool stats). We take a fresh
  // snapshot via getAllAsyncAgents() on every store notification rather
  // than mutating in place — gives us straightforward referential
  // semantics for React to diff against.
  const [asyncAgents, setAsyncAgents] = useState<AsyncAgentEntry[]>(() => getAllAsyncAgents());

  const permissionResolverRef = useRef<((decision: PermissionDecision) => void) | null>(null);
  // Resolver for the in-flight AskUserQuestion call (mirrors the permission
  // resolver). `null` answers means the user cancelled / declined.
  const questionResolverRef = useRef<((response: UserQuestionResponse | null) => void) | null>(
    null,
  );
  const pendingClearContextRef = useRef(false);
  const pendingFeedbackRef = useRef<string | null>(null);
  // Stage 20: refs that the notification auto-trigger subscriber reads
  // synchronously. State variables would be stale inside the subscriber
  // closure (it's set up once on mount), so we mirror them into refs
  // and update on every render via the useEffect below.
  const isLoadingRef = useRef(false);
  const permissionPromptRef = useRef<PermissionPromptState | null>(null);
  const submitRef = useRef<((text: string) => Promise<SubmitResult>) | null>(null);
  const sessionRulesRef = useRef<PermissionRuleSet>({ allow: [], deny: [] });
  const engineRef = useRef<QueryEngine | null>(null);
  const sessionIdRef = useRef<string>(createSessionId());

  // Ink's safe stdout writer (clears the live frame, writes, restores it).
  // Mirrored into a ref because the engine-event consumer loop closes over an
  // earlier render scope; the ref always points at the current writer.
  const { write: writeStdout } = useStdout();
  const writeStdoutRef = useRef(writeStdout);
  writeStdoutRef.current = writeStdout;

  // Editor launcher (provided by App, which owns the TTY). Mirrored into a ref
  // for the same reason as writeStdout — the event loop closes over an older
  // render scope.
  const openEditorRef = useRef(openEditor);
  openEditorRef.current = openEditor;

  // Streaming-text throttling lives in ./useAgentSession/streamThrottle.ts —
  // coalesce SSE chunks into a 30ms window (≈33 fps) so fast models don't
  // force a full Ink frame repaint per chunk.
  const { pushText, cancelPendingText } = useStreamThrottle(setStreamingText);
  // ToolContext bridge (live sessionId getter + AskUserQuestion bridge) lives
  // in ./useAgentSession/toolContext.ts.
  const toolContext = useToolContextBridge({
    sessionIdRef,
    setSpinnerLabel,
    setQuestionPrompt,
    questionResolverRef,
  });

  // Global-store subscriptions (todos, tasks, task-mode, tool/progress
  // bridges, async agents) live in ./useAgentSession/storeBridges.ts.
  useStoreBridges({
    sessionIdRef,
    setTodosState,
    setTasksState,
    setTaskModeState,
    setToolCalls,
    setAsyncAgents,
  });

  // Stage 20 idle auto-resume lives in ./useAgentSession/notifications.ts.
  useNotificationAutoResume({
    isLoading,
    permissionPrompt,
    isLoadingRef,
    permissionPromptRef,
    submitRef,
  });

  // Permission settings + settings diagnostics load lives in bootstrap.ts.
  usePermissionSettingsLoad({ setPermissionSettings, setSystemNotice });

  // Session initialization / restore (engine construction) lives in
  // ./useAgentSession/bootstrap.ts.
  useSessionBootstrap({
    model,
    permissionMode,
    shouldResume,
    resumeSessionId,
    permissionSettings,
    toolContext,
    sessionIdRef,
    sessionRulesRef,
    engineRef,
    permissionResolverRef,
    setMessages,
    setTotalUsage,
    setSystemNotice,
    setCurrentModel,
    setActivePermissionMode,
    setSpinnerLabel,
    setPermissionPrompt,
  });

  // interrupt / resolvePermission / resolveQuestion live in
  // ./useAgentSession/permissionDialog.ts.
  const { interrupt, resolvePermission, resolveQuestion } = usePermissionDialog({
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
  });

  // Ctrl+O — open/close the full-screen verbose transcript overlay.
  const toggleTranscript = useCallback(() => {
    setTranscriptOpen((v) => !v);
  }, []);
  const closeTranscript = useCallback(() => {
    setTranscriptOpen(false);
  }, []);

  const submit = useCallback(
    async (text: string): Promise<SubmitResult> => {
      const trimmed = text.trim();
      // Stage 20: empty text is valid when the auto-trigger
      // (subscribePendingNotifications below) wakes us up to drain the
      // notification queue. submitMessage("") routes to submitInternal
      // which prepends the queued <task-notification> blocks as the
      // turn's user content. Reject empty input only when there's also
      // nothing in the queue.
      if (!trimmed && pendingNotificationCount() === 0) {
        return { handled: false };
      }

      if (trimmed === "/exit" || trimmed === "/quit" || trimmed === "/bye") {
        onExit();
        return { handled: true };
      }

      // Bash mode (`!cmd`): run a shell command directly, bypassing the LLM.
      // Implementation lives in ./useAgentSession/bashCommand.ts.
      if (trimmed.startsWith("!")) {
        const command = trimmed.slice(1).trim();
        if (!command) return { handled: true };
        await runBashCommand(command, toolContext, setSystemNotice);
        return { handled: true };
      }

      if (!engineRef.current) {
        setSystemNotice({
          tone: "error",
          title: "QueryEngine is not ready",
          body: "Please wait for initialization to finish.",
        });
        return { handled: true };
      }

      // Classify the input: system command (synchronous notice) vs. LLM-
      // triggering (skill / user-defined / built-in prompt command, or plain
      // chat) — the latter engages the full agentic loop. See classifyUserInput.
      const { isLlmTriggering } = classifyUserInput(trimmed);

      cancelPendingText();
      setStreamingText("");
      setToolCalls([]);
      setSystemNotice(null);
      // A new turn (or command) dismisses any open stage-33 overlay.
      setResumePicker(null);
      setDiffView(null);
      setMemoryPicker(null);
      setPermissionView(null);
      if (isLlmTriggering) {
        setLastUsage(null);
        // Persist what the user actually typed (`/hello-world Easy Agent`)
        // rather than the expanded SKILL.md body. The expanded prompt is
        // an internal/wire-only artifact — keeping the transcript clean
        // means /resume replays the same UX the user originally saw.
        //
        // Stage 20: skip this when `trimmed` is empty — that means we're
        // here via the auto-trigger from subscribePendingNotifications,
        // and the queued <task-notification> is itself the user-side
        // transcript entry (added inside submitInternal). Persisting an
        // empty user message would pollute the transcript and confuse
        // /resume.
        if (trimmed.length > 0) {
          // Stage 26: open the file-history turn before persisting, so the
          // user-message entry and any snapshot taken this turn share an id.
          const messageId = engineRef.current.beginUserTurn();
          await appendTranscriptEntry(toolContext.cwd, sessionIdRef.current, {
            type: "message",
            timestamp: new Date().toISOString(),
            role: "user",
            message: { role: "user", content: trimmed },
            messageId,
          });
        }
      }
      setPermissionPrompt(null);
      const needsLoading = isLlmTriggering || trimmed.startsWith("/compact");
      setIsLoading(needsLoading);
      setSpinnerLabel(
        trimmed.startsWith("/compact")
          ? "Compacting"
          : trimmed.length === 0
            ? "Background sub-agent finished — replying"
            : "Thinking",
      );

      try {
        const eventContext: EventContext = {
          cwd: toolContext.cwd,
          sessionIdRef,
          engineRef,
          writeStdoutRef,
          openEditorRef,
          pushText,
          cancelPendingText,
          setSpinnerLabel,
          setStreamingText,
          setToolCalls,
          setSystemNotice,
          setPermissionPrompt,
          setMessages,
          setLastUsage,
          setTotalUsage,
          setIsLoading,
          setCurrentModel,
          setActivePermissionMode,
          setTaskModeState,
          setTodosState,
          setResumePicker,
          setResumePickerIndex,
          setDiffView,
          setMemoryPicker,
          setMemoryPickerIndex,
          setPermissionView,
          setPluginView,
        };

        const run = engineRef.current.submitMessage(trimmed);

        while (true) {
          const { value, done } = await run.next();
          if (done) {
            if (value.reason === "aborted" && !pendingClearContextRef.current) {
              setSystemNotice({
                tone: "info",
                title: "Interrupted",
                body: "Use /exit, /quit, /bye, or Ctrl+D to exit.",
              });
            }
            break;
          }

          await applyEvent(eventContext, value);
        }
      } catch (error: unknown) {
        if (error instanceof Error && error.name === "AbortError") {
          setSystemNotice({
            tone: "info",
            title: "Interrupted",
            body: "Use /exit, /quit, /bye, or Ctrl+D to exit.",
          });
        } else {
          setSystemNotice({
            tone: "error",
            title: "Unhandled error",
            body: error instanceof Error ? error.message : String(error),
          });
        }
      } finally {
        setIsLoading(false);
        permissionResolverRef.current = null;
        setPermissionPrompt(null);
        // A question left hanging (loop aborted mid-ask) → resolve null so the
        // awaiting tool call unblocks instead of leaking a promise.
        if (questionResolverRef.current) {
          questionResolverRef.current(null);
          questionResolverRef.current = null;
        }
        setQuestionPrompt(null);
      }

      // After the loop completes, check if we need to clear context and re-submit
      if (pendingClearContextRef.current && engineRef.current) {
        pendingClearContextRef.current = false;
        const planContent = await readPlan();
        if (planContent) {
          const implementMsg = engineRef.current.clearContextAndImplement(planContent);
          cancelPendingText();
          setMessages([]);
          setStreamingText("");
          setToolCalls([]);
          setLastUsage(null);
          clearTodos(sessionIdRef.current);
          setSystemNotice({
            tone: "info",
            title: "Context cleared",
            body: "Starting fresh with the approved plan. Implementing...",
          });
          return submit(implementMsg);
        }
      }

      // After plan rejection with feedback, re-submit the feedback so the model continues planning
      if (pendingFeedbackRef.current && engineRef.current) {
        const feedback = pendingFeedbackRef.current;
        pendingFeedbackRef.current = null;
        return submit(
          `User rejected the plan. Feedback: ${feedback}\n\nPlease revise your plan based on this feedback.`,
        );
      }

      return { handled: true };
    },
    [onExit, toolContext.cwd, cancelPendingText, pushText],
  );

  // Stage 20: expose `submit` to the notification subscriber via a ref.
  // The subscriber is set up once on mount and would otherwise close
  // over a stale `submit` reference. The ref is updated on every render
  // so the subscriber always gets the freshest `submit`.
  useEffect(() => {
    submitRef.current = submit;
  }, [submit]);

  return {
    state: {
      messages,
      isLoading,
      spinnerLabel,
      streamingText,
      toolCalls,
      todos,
      tasks,
      taskMode,
      lastUsage,
      totalUsage,
      systemNotice,
      permissionPrompt,
      questionPrompt,
      permissionMode: activePermissionMode,
      currentModel,
      asyncAgents,
      transcriptOpen,
      resumePicker,
      resumePickerIndex,
      diffView,
      memoryPicker,
      memoryPickerIndex,
      permissionView,
      pluginView,
    },
    actions: {
      submit,
      interrupt,
      resolvePermission,
      resolveQuestion,
      toggleTranscript,
      closeTranscript,
      // A command result panel and the /diff panel share one dismiss path.
      dismissNotice: () => {
        setSystemNotice(null);
        setDiffView(null);
      },
      showNotice: (notice: SystemNotice) => setSystemNotice(notice),
      // Resume-picker controls, driven by useResumePicker.
      moveResumePicker: (nextIndex: number) => setResumePickerIndex(nextIndex),
      closeResumePicker: () => setResumePicker(null),
      // Selecting a session closes the picker and re-invokes `/resume <id>`,
      // reusing the engine's in-process switch (session_switched).
      confirmResume: (sessionId: string) => {
        setResumePicker(null);
        void submit(`/resume ${sessionId}`);
      },
      // Memory-picker controls, driven by useMemoryPicker.
      moveMemoryPicker: (nextIndex: number) => setMemoryPickerIndex(nextIndex),
      closeMemoryPicker: () => setMemoryPicker(null),
      // Selecting a file closes the picker and re-invokes `/memory edit <n>`,
      // reusing the engine's $EDITOR launch (open_editor).
      confirmMemoryEdit: (pickIndex: number) => {
        setMemoryPicker(null);
        void submit(`/memory edit ${pickIndex + 1}`);
      },
      // Permission-manager controls. Mutations call the engine directly (write +
      // reload) and feed back the fresh view so the overlay stays open.
      closePermissions: () => setPermissionView(null),
      closePlugins: () => setPluginView(null),
      // Plugin-manager actions. The engine performs the write, reconciles the
      // live registries, and returns a fresh snapshot so the overlay stays open
      // and in sync. Rejections propagate so the overlay can show the reason.
      pluginMutate: async (action: PluginMutation): Promise<void> => {
        const engine = engineRef.current;
        if (!engine) return;
        const next = await engine.mutatePlugin(action);
        setPluginView(next);
      },
      pluginPreview: async (pluginId: string): Promise<PluginInstallPreview> => {
        const engine = engineRef.current;
        if (!engine) throw new Error("Plugin manager is not ready.");
        return engine.previewPlugin(pluginId);
      },
      permissionMutate: (op: "allow" | "deny" | "remove", rule: string, scope: SettingSource) => {
        const engine = engineRef.current;
        if (!engine) return;
        void engine
          .mutatePermissionRule(op, rule, scope)
          .then((next) => setPermissionView(next))
          .catch((error: unknown) => {
            setSystemNotice({
              tone: "error",
              title: "Permission update failed",
              body: error instanceof Error ? error.message : String(error),
            });
            setPermissionView(null);
          });
      },
    },
  };
}
