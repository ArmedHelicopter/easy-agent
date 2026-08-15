/**
 * eventReducer.ts — the QueryEngineEvent dispatch switch, extracted from
 * useAgentSession. `applyEvent` folds a single engine event into the UI's
 * React state (and the transcript on disk) exactly as the inline switch in
 * the pre-split hook did. It is deliberately a plain async function, not a
 * hook: it has no rules-of-hooks constraints and is called once per event
 * inside the submit loop.
 */

import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { MessageParam } from "@anthropic-ai/sdk/resources/messages.js";
import type {
  DiffViewData,
  MemoryPickerItem,
  PermissionsViewData,
  PluginViewData,
  QueryEngine,
  QueryEngineEvent,
  ResumeSessionInfo,
} from "../../../core/queryEngine.js";
import { toolResultText } from "../../../tools/Tool.js";
import type { PermissionPromptState, SystemNotice, ToolCallInfo, UsageSummary } from "../../types.js";
import type { TaskMode } from "../../../state/taskModeStore.js";
import type { TodoItem } from "../../../types/todo.js";
import { buildTokenBudgetSnapshot } from "../../../utils/tokens.js";
import { appendCompactionSnapshot, appendTranscriptEntry } from "../../../session/storage.js";
import { configureFileHistory, restoreFileHistorySnapshots } from "../../../session/fileHistory.js";
import { getPlansDirectory } from "../../../context/plans.js";
import {
  markToolCallComplete,
  buildCommandNotice,
  CLEAR_TERMINAL,
  tokenWarningNotice,
  turnCompleteNotice,
  compactionNotice,
  apiRetryNotice,
} from "./notices.js";
import { formatToolInputPreview } from "../../utils/toolCardFormat.js";
import { clearTodos, getTodos } from "../../../state/todoStore.js";
import {
  clearAllSubAgentProgress,
  getSubAgentProgress,
} from "../../../state/subAgentProgressStore.js";
import { clearAllBashProgress } from "../../../state/bashProgressStore.js";
import { clearAllToolStatus } from "../../../state/toolStatusStore.js";
import { clearUiNotices } from "../../../state/uiNoticeStore.js";
import { removeSandboxViolationTags } from "../../../sandbox/index.js";

export interface EventContext {
  cwd: string;
  sessionIdRef: MutableRefObject<string>;
  engineRef: MutableRefObject<QueryEngine | null>;
  writeStdoutRef: MutableRefObject<((text: string) => void) | undefined>;
  openEditorRef: MutableRefObject<
    ((filePath: string) => Promise<{ ok: boolean; error?: string }>) | undefined
  >;
  pushText(chunk: string): void;
  cancelPendingText(): void;

  setSpinnerLabel: Dispatch<SetStateAction<string>>;
  setStreamingText: Dispatch<SetStateAction<string>>;
  setToolCalls: Dispatch<SetStateAction<ToolCallInfo[]>>;
  setSystemNotice: Dispatch<SetStateAction<SystemNotice | null>>;
  setPermissionPrompt: Dispatch<SetStateAction<PermissionPromptState | null>>;
  setMessages: Dispatch<SetStateAction<MessageParam[]>>;
  setLastUsage: Dispatch<SetStateAction<UsageSummary | null>>;
  setTotalUsage: Dispatch<SetStateAction<UsageSummary | null>>;
  setIsLoading: Dispatch<SetStateAction<boolean>>;
  setCurrentModel: Dispatch<SetStateAction<string>>;
  setActivePermissionMode: Dispatch<SetStateAction<string>>;
  setTaskModeState: Dispatch<SetStateAction<TaskMode>>;
  setTodosState: Dispatch<SetStateAction<TodoItem[]>>;
  setResumePicker: Dispatch<SetStateAction<ResumeSessionInfo[] | null>>;
  setResumePickerIndex: Dispatch<SetStateAction<number>>;
  setDiffView: Dispatch<SetStateAction<DiffViewData | null>>;
  setMemoryPicker: Dispatch<SetStateAction<MemoryPickerItem[] | null>>;
  setMemoryPickerIndex: Dispatch<SetStateAction<number>>;
  setPermissionView: Dispatch<SetStateAction<PermissionsViewData | null>>;
  setPluginView: Dispatch<SetStateAction<PluginViewData | null>>;
}

export async function applyEvent(ctx: EventContext, value: QueryEngineEvent): Promise<void> {
  const {
    cwd,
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
  } = ctx;

  switch (value.type) {
    case "text":
      // Coalesce rapid SSE chunks into a 30ms window. Without this
      // every chunk forces a full Ink frame repaint, and combined
      // with the TodoList / ToolCallList above it the terminal
      // flickers and refuses to scroll.
      pushText(value.text);
      break;
    case "thinking_start":
      // Stage 34: mirror source — during the thinking stream we only
      // surface a spinner ("✻ Thinking…"), not the reasoning text.
      // The finished thinking block lands in the committed assistant
      // message and renders (folded) via ConversationView.
      setSpinnerLabel("Thinking");
      break;
    case "thinking_delta":
    case "thinking_done":
    case "redacted_thinking":
      // No live-text rendering (source shows thinking only once the
      // block completes and is committed to the transcript).
      break;
    case "tool_use_start": {
      // For the Agent tool: by the time tool_use_start fires the
      // agentTool body has either not started yet OR has already
      // pushed the initial snapshot to the store (depends on the
      // event-loop interleave). Pull the current store value so
      // the very first render of the card is rich, not "Using
      // tool: Agent". Subsequent updates flow through the store
      // subscription set up above.
      const seeded = value.name === "Agent" ? getSubAgentProgress(value.id) : undefined;
      setToolCalls((prev) => [
        ...prev,
        {
          id: value.id,
          name: value.name,
          ...(seeded ? { subAgentProgress: seeded } : {}),
        },
      ]);
      await appendTranscriptEntry(cwd, sessionIdRef.current, {
        type: "tool_event",
        timestamp: new Date().toISOString(),
        name: value.name,
        phase: "start",
      });
      break;
    }
    case "permission_request":
      setSpinnerLabel("Waiting for permission");
      setPermissionPrompt({
        toolName: value.request.toolName,
        summary: value.request.summary,
        risk: value.request.risk,
        ruleHint: value.request.ruleHint,
        input: value.request.input,
      });
      break;
    case "tool_use_done": {
      const resultText = toolResultText(value.result.content);
      const isPlanFileWrite =
        (value.name === "Write" || value.name === "Edit") &&
        resultText.includes(getPlansDirectory());
      const inputPreview = formatToolInputPreview(value.input);
      // Strip the model-only <sandbox_violations> tag from the
      // user-visible error message. The tag stays in the tool
      // result that goes back to the model (so it can interpret
      // sandbox denials), but humans see clean stderr only.
      const rawErrorMessage = value.result.isError ? resultText : undefined;
      const errorMessage = rawErrorMessage
        ? removeSandboxViolationTags(rawErrorMessage)
        : undefined;
      setToolCalls((prev) =>
        markToolCallComplete(prev, value.id, {
          resultLength: resultText.length,
          isError: value.result.isError,
          displayName: isPlanFileWrite ? "Updated plan" : undefined,
          displayHint: isPlanFileWrite ? "/plan to preview" : undefined,
          inputPreview,
          input: value.input,
          errorMessage,
        }),
      );
      await appendTranscriptEntry(cwd, sessionIdRef.current, {
        type: "tool_event",
        timestamp: new Date().toISOString(),
        name: value.name,
        phase: "done",
        resultLength: resultText.length,
        isError: value.result.isError,
      });
      break;
    }
    case "assistant_message":
      // The full assistant text is committed to `messages` and will
      // render via ConversationView. Drop any unflushed pending
      // chunk so it can't overwrite the cleared streaming line.
      cancelPendingText();
      setStreamingText("");
      await appendTranscriptEntry(cwd, sessionIdRef.current, {
        type: "message",
        timestamp: new Date().toISOString(),
        role: "assistant",
        message: value.message,
        ...(engineRef.current!.getCurrentMessageId()
          ? { messageId: engineRef.current!.getCurrentMessageId()! }
          : {}),
      });
      break;
    case "tool_result_message":
      setSpinnerLabel("Thinking");
      setPermissionPrompt(null);
      // Tool results are now committed to `messages` — the cards
      // will render inline in ConversationView from here on, so we
      // drop the live in-flight cards to avoid duplication and, more
      // importantly, to keep the final assistant text rendered
      // BELOW its tool calls (not above them).
      setToolCalls([]);
      // Sub-agent progress entries lived alongside in-flight cards;
      // since we just dropped those cards, drop the matching store
      // entries too. ConversationView renders the historical Agent
      // card from the formatted tool_result text, not the store.
      clearAllSubAgentProgress();
      clearAllBashProgress();
      clearAllToolStatus();
      await appendTranscriptEntry(cwd, sessionIdRef.current, {
        type: "message",
        timestamp: new Date().toISOString(),
        role: "user",
        message: value.message,
        ...(engineRef.current!.getCurrentMessageId()
          ? { messageId: engineRef.current!.getCurrentMessageId()! }
          : {}),
      });
      break;
    case "messages_updated":
      setMessages(value.messages);
      break;
    case "usage_updated": {
      const engineMessages = engineRef.current?.getState().messages ?? [];
      const usageAnchorIndex = engineMessages.length > 0 ? engineMessages.length - 1 : -1;
      const snapshot = buildTokenBudgetSnapshot(engineMessages, {
        usage: value.lastCallUsage,
        usageAnchorIndex,
      });
      const contextPercent = Math.round(
        (snapshot.estimatedConversationTokens / snapshot.contextWindow) * 100,
      );
      const turnInput =
        value.turnUsage.input_tokens +
        (value.turnUsage.cache_creation_input_tokens ?? 0) +
        (value.turnUsage.cache_read_input_tokens ?? 0);
      const totalInput =
        value.totalUsage.input_tokens +
        (value.totalUsage.cache_creation_input_tokens ?? 0) +
        (value.totalUsage.cache_read_input_tokens ?? 0);
      setLastUsage({
        input: turnInput,
        output: value.turnUsage.output_tokens,
        contextTokens: snapshot.estimatedConversationTokens,
        contextPercent,
      });
      setTotalUsage({
        input: totalInput,
        output: value.totalUsage.output_tokens,
        contextTokens: snapshot.estimatedConversationTokens,
        contextPercent,
      });
      await appendTranscriptEntry(cwd, sessionIdRef.current, {
        type: "usage",
        timestamp: new Date().toISOString(),
        turn: value.turnUsage,
        total: value.totalUsage,
      });
      break;
    }
    case "command_progress":
      // Long-running local commands (plugin install/update/marketplace
      // operations) yield before their first await. Enter a real busy
      // state so Ink has both an immediate frame and an active animation
      // source; this also guarantees the final command result repaints
      // when busy flips back to false.
      setIsLoading(true);
      setSpinnerLabel(value.spinnerLabel);
      setSystemNotice({
        tone: "info",
        title: value.title,
        body: value.message,
      });
      break;
    case "command":
      // Slash-command output is a blocking panel: it pins above the
      // input, suppresses typing, and waits for Esc — matching Claude's
      // local-jsx commands. (Skill / user prompt commands never reach
      // here; they expand into a model turn, so they stay non-blocking.)
      setIsLoading(false);
      setSystemNotice({
        ...buildCommandNotice(value.message, value.kind),
        dismissable: true,
      });
      await appendTranscriptEntry(cwd, sessionIdRef.current, {
        type: "system",
        timestamp: new Date().toISOString(),
        level: value.kind,
        message: value.message,
      });
      break;
    case "notice":
      // Transient, non-blocking feedback (e.g. image attached). Unlike a
      // `command` panel it has no `dismissable` flag, so it never hides
      // the input — it just shows above it and is replaced by the next.
      setSystemNotice({ tone: value.tone, title: value.title, body: value.body });
      break;
    case "resume_picker":
      // `/resume` (no arg) → open the interactive session picker.
      // useResumePicker owns the keyboard from here; Enter re-invokes
      // `/resume <id>` to perform the actual in-process switch.
      setResumePicker(value.sessions);
      setResumePickerIndex(0);
      break;
    case "diff_view":
      // `/diff` → colorized panel (dismissed with Esc, like a command).
      setDiffView(value.data);
      break;
    case "memory_picker":
      // `/memory` (no args) → interactive file picker; Enter re-invokes
      // `/memory edit <n>` to launch $EDITOR.
      setMemoryPicker(value.items);
      setMemoryPickerIndex(0);
      break;
    case "permissions_view":
      // `/permissions` (no args) → interactive allow/deny manager. The
      // overlay mutates rules directly via engine.mutatePermissionRule().
      setPermissionView(value.data);
      break;
    case "plugin_view":
      // `/plugin` (no args) → interactive plugin/marketplace manager. The
      // overlay applies changes via engine.mutatePlugin().
      setIsLoading(false);
      setSystemNotice(null);
      setPluginView(value.data);
      break;
    case "open_editor": {
      // `/memory edit <n>` → hand the TTY to $EDITOR. The launcher
      // (App, via useStdin) suspends Ink's raw mode, runs the editor with
      // inherited stdio, then restores + repaints. We await it inline so
      // the result notice fires only after the editor exits.
      const launcher = openEditorRef.current;
      if (!launcher) {
        setSystemNotice({
          tone: "error",
          title: "Cannot open editor",
          body: "No editor handler is available in this session.",
        });
        break;
      }
      const result = await launcher(value.filePath);
      if (result.ok) {
        setSystemNotice({
          tone: "info",
          title: "Memory file saved",
          body: `Edited ${value.label}\n${value.filePath}`,
        });
      } else {
        setSystemNotice({
          tone: "error",
          title: "Editor did not complete",
          body: result.error ?? "Unknown error opening the editor.",
        });
      }
      break;
    }
    case "compacted": {
      setSystemNotice(compactionNotice(value.trigger));
      if (value.trigger !== "micro") {
        const compactedMessages = engineRef.current?.getState().messages ?? [];
        await appendCompactionSnapshot(
          cwd,
          sessionIdRef.current,
          value.trigger as "auto" | "manual",
          compactedMessages,
        );
      } else {
        await appendTranscriptEntry(cwd, sessionIdRef.current, {
          type: "system",
          timestamp: new Date().toISOString(),
          level: "info",
          message: `compaction:${value.trigger}`,
        });
      }
      break;
    }
    case "model_changed":
      setCurrentModel(value.model);
      break;
    case "mode_changed":
      setActivePermissionMode(value.mode);
      break;
    case "task_mode_changed":
      setTaskModeState(value.mode);
      break;
    case "session_switched": {
      // Stage 33: `/resume <n|id>` swapped the engine's conversation in
      // place. Rebind the UI to the resumed session: new id (so tools
      // and transcript appends target it), restored messages + usage,
      // and the file-history snapshots so /rewind keeps working.
      cancelPendingText();
      setStreamingText("");
      setToolCalls([]);
      clearAllSubAgentProgress();
      clearAllBashProgress();
      clearAllToolStatus();
      clearUiNotices();
      setResumePicker(null);
      setDiffView(null);
      setMemoryPicker(null);
      setPermissionView(null);
      clearTodos(sessionIdRef.current);
      sessionIdRef.current = value.sessionId;
      // Repaint the restored conversation cleanly. Ink's <Static> only
      // resets its print cursor when the item count DROPS, so we blank the
      // list first (commit 1 → Static resets), wipe the terminal, then
      // restore the messages on a later tick (commit 2 → Static reprints
      // from a clean slate). A single setMessages(restored) would leave the
      // cursor past the end and the screen would look empty after the clear
      // — which reads as "/resume didn't switch".
      setMessages([]);
      setTotalUsage({
        input: value.totalUsage.input_tokens,
        output: value.totalUsage.output_tokens,
      });
      setLastUsage(null);
      setTodosState(getTodos(value.sessionId));
      try {
        await configureFileHistory(cwd, value.sessionId);
        if (value.fileHistorySnapshots.length > 0) {
          restoreFileHistorySnapshots(value.fileHistorySnapshots);
        }
      } catch {
        // file-history rebind is best-effort
      }
      writeStdoutRef.current?.(CLEAR_TERMINAL);
      {
        const restoredMessages = value.messages;
        setTimeout(() => setMessages(restoredMessages), 0);
      }
      break;
    }
    case "session_cleared":
      cancelPendingText();
      setMessages([]);
      setStreamingText("");
      setToolCalls([]);
      setLastUsage(null);
      clearTodos(sessionIdRef.current);
      clearAllSubAgentProgress();
      clearAllBashProgress();
      clearAllToolStatus();
      clearUiNotices();
      // Wipe the terminal so the previous conversation is gone from the
      // screen and scrollback, matching the user's expectation that
      // /clear starts from a blank slate. React state was just reset
      // above, so the live frame Ink restores after the escape is the
      // empty post-clear UI.
      writeStdoutRef.current?.(CLEAR_TERMINAL);
      break;
    case "token_warning": {
      const notice = tokenWarningNotice(value.warning);
      if (notice) setSystemNotice(notice);
      break;
    }
    case "api_retry": {
      // Stage 27: the API layer is backing off before re-issuing a
      // request after a transient failure. Show a transient notice with
      // the countdown so the user knows we're retrying, not hung.
      setSpinnerLabel("Retrying");
      setSystemNotice(apiRetryNotice(value));
      break;
    }
    case "stream_restart":
      // Stage 27: about to re-run the turn (max_tokens escalation or
      // reactive compact). Drop any partially-streamed text so the
      // re-run renders cleanly instead of concatenating.
      cancelPendingText();
      setStreamingText("");
      if (value.reason === "reactive_compact") {
        setSystemNotice({
          tone: "info",
          title: "Context compacted",
          body: "The prompt exceeded the context window — history was summarized and the request retried.",
        });
      }
      break;
    case "turn_complete": {
      const notice = turnCompleteNotice(value.reason, value.turnCount);
      if (notice) setSystemNotice(notice);
      break;
    }
    case "error":
      setSystemNotice({
        tone: "error",
        title: "Agent error",
        body: value.error.message,
      });
      await appendTranscriptEntry(cwd, sessionIdRef.current, {
        type: "system",
        timestamp: new Date().toISOString(),
        level: "error",
        message: value.error.message,
      });
      break;
  }
}
