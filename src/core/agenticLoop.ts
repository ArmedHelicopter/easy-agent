import type { ContentBlockParam, MessageParam } from "@anthropic-ai/sdk/resources/messages.js";
import { streamMessage } from "../services/api/streaming.js";
import { ESCALATED_MAX_TOKENS, MAX_OUTPUT_TOKENS_RECOVERY_LIMIT } from "../services/api/client.js";
import { compactMessages } from "../context/compaction.js";
import { tokenCountWithEstimation } from "../utils/tokens.js";
import { calculateTokenWarningState } from "../context/autoCompact.js";
import type { ContentBlock, TextBlock, Usage } from "../types/message.js";
import { runStopHooks, runSubagentStopHooks } from "../hooks/index.js";
import { scientificReviewStopHold } from "../services/scientific/reviewProtocol.js";
import { runTools } from "./agenticLoop/toolExecution.js";
import { drainUnreadMessages, formatMailboxAttachment } from "../utils/teammateMailbox.js";
import type {
  AgenticLoopEvent,
  AgenticLoopResult,
  LoopState,
  QueryParams,
} from "./agenticLoop/types.js";

export const MAX_TOOL_TURNS = 50;

/**
 * Stage 27: injected when output is truncated and the silent 64K escalation
 * already happened — the model is asked to resume from the cut point. Copied
 * verbatim from source (query.ts) because the wording is load-bearing: it
 * stops the model from apologizing / recapping (which would waste the very
 * tokens we're trying to conserve).
 */
const MAX_OUTPUT_TOKENS_RECOVERY_PROMPT =
  "Output token limit hit. Resume directly — no apology, no recap of what you were doing. " +
  "Pick up mid-thought if that is where the cut happened. Break remaining work into smaller pieces.";

/**
 * Extract the joined plain-text from an assistant message's content
 * blocks. Used as the `last_assistant_message` payload for Stop /
 * SubagentStop hooks. Returns `undefined` when there's no text at
 * all (e.g. a turn whose entire output is tool_use blocks).
 */
function extractLastAssistantText(content: ContentBlock[]): string | undefined {
  const text = content
    .filter((block): block is TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("\n")
    .trim();
  return text.length > 0 ? text : undefined;
}

export async function* query(
  params: QueryParams,
): AsyncGenerator<AgenticLoopEvent, AgenticLoopResult> {
  const maxTurns = params.maxTurns ?? MAX_TOOL_TURNS;
  let state: LoopState = {
    messages: [...params.messages],
    turnCount: 0,
    aborted: false,
  };
  const totalUsage: Usage = {
    input_tokens: 0,
    output_tokens: 0,
  };
  let lastCallUsage: Usage = {
    input_tokens: 0,
    output_tokens: 0,
  };

  // Stop-hook re-entry guard — see the call site below for context.
  let stopHookFired = false;
  // Scientific-review hold: bounce the main agent once if a skillGroups
  // expert finished and scientific-reviewer has not audited it.
  let reviewHoldFired = false;

  // ─── Stage 27: recovery state ────────────────────────────────────
  // `maxOutputTokensOverride`: while set, the next API call uses this higher
  //   max_tokens (the silent 64K escalation). Reset to undefined after a
  //   normal turn or once multi-turn recovery takes over.
  // `maxOutputTokensRecoveryCount`: how many continuation prompts we've
  //   injected after the escalation still hit the cap (bounded by the limit).
  // `hasAttemptedReactiveCompact`: one-shot guard so a prompt-too-long error
  //   triggers compaction at most once — without it, "compact → still too
  //   long → compact" would loop forever burning API calls.
  let maxOutputTokensOverride: number | undefined = undefined;
  let maxOutputTokensRecoveryCount = 0;
  let hasAttemptedReactiveCompact = false;

  while (state.turnCount < maxTurns) {
    if (params.abortSignal?.aborted) {
      const abortedState = { ...state, aborted: true };
      yield { type: "turn_complete", reason: "aborted", turnCount: state.turnCount };
      return { state: abortedState, usage: totalUsage, lastCallUsage, reason: "aborted" };
    }

    const nextTurnCount = state.turnCount + 1;

    // Token budget check before API call (skip first turn — let the API decide)
    if (state.turnCount > 0) {
      const estimatedTokens = tokenCountWithEstimation(state.messages, {
        usage: lastCallUsage.input_tokens > 0 ? lastCallUsage : undefined,
        usageAnchorIndex: lastCallUsage.input_tokens > 0 ? state.messages.length - 1 : undefined,
        systemPrompt: params.systemPrompt,
      });
      const warningState = calculateTokenWarningState(estimatedTokens, params.model);

      if (warningState.state !== "normal") {
        yield { type: "token_warning", warning: warningState };
      }

      if (warningState.state === "blocking") {
        yield {
          type: "error",
          error: new Error(
            `Context window limit reached (${estimatedTokens} tokens estimated, blocking limit ${warningState.blockingLimit}, window ${warningState.contextWindow}). ` +
              `Use /compact to free space.`,
          ),
        };
        yield { type: "turn_complete", reason: "blocking_limit", turnCount: nextTurnCount };
        return {
          state: { ...state, turnCount: nextTurnCount },
          usage: totalUsage,
          lastCallUsage,
          reason: "blocking_limit",
        };
      }
    }

    const currentTools = params.getTools ? params.getTools() : params.tools;
    const stream = streamMessage({
      messages: [...state.messages],
      model: params.model,
      system: params.systemPrompt,
      tools: currentTools && currentTools.length > 0 ? currentTools : undefined,
      signal: params.abortSignal,
      // Stage 27: silent 64K escalation override (undefined → default cap).
      ...(maxOutputTokensOverride !== undefined ? { maxTokens: maxOutputTokensOverride } : {}),
      querySource: params.querySource,
    });

    let assistantContent: ContentBlock[] = [];
    let stopReason = "";
    // Stage 27: capture a surfaced stream error so the outer scope can decide
    // on a recovery path (reactive compact) instead of failing inline.
    let streamError: { error: Error; category?: string } | undefined;

    while (true) {
      const { value, done } = await stream.next();
      if (done) {
        const streamResult = value;
        if (!streamResult) {
          yield { type: "turn_complete", reason: "model_error", turnCount: nextTurnCount };
          return {
            state: { ...state, turnCount: nextTurnCount },
            usage: totalUsage,
            lastCallUsage,
            reason: "model_error",
          };
        }

        lastCallUsage = { ...streamResult.usage };
        totalUsage.input_tokens += streamResult.usage.input_tokens;
        totalUsage.output_tokens += streamResult.usage.output_tokens;
        totalUsage.cache_creation_input_tokens =
          (totalUsage.cache_creation_input_tokens ?? 0) +
          (streamResult.usage.cache_creation_input_tokens ?? 0);
        totalUsage.cache_read_input_tokens =
          (totalUsage.cache_read_input_tokens ?? 0) +
          (streamResult.usage.cache_read_input_tokens ?? 0);
        assistantContent = streamResult.assistantMessage.content as ContentBlock[];
        stopReason = streamResult.stopReason;
        break;
      }

      switch (value.type) {
        case "text":
          yield value;
          break;
        case "thinking_start":
        case "thinking_delta":
        case "thinking_done":
        case "redacted_thinking":
          yield value;
          break;
        case "tool_use_start":
          yield value;
          break;
        case "retry":
          // The API layer is backing off before re-issuing the request.
          // Surface it so the UI can show the countdown; no content was
          // streamed yet, so nothing needs clearing.
          yield {
            type: "api_retry",
            attempt: value.attempt,
            maxRetries: value.maxRetries,
            delayMs: value.delayMs,
            message: value.errorMessage,
          };
          break;
        case "error":
          // Capture and break; the post-stream block decides whether to
          // recover (reactive compact) or surface the error.
          streamError = { error: value.error, category: value.category };
          break;
      }
      if (streamError) break;
    }

    // ─── Stage 27: stream error handling (reactive compact) ──────────
    if (streamError) {
      // Prompt-too-long → summarize the history once and retry the turn.
      // Guarded by hasAttemptedReactiveCompact so we never loop on it.
      if (
        streamError.category === "prompt_too_long" &&
        !hasAttemptedReactiveCompact &&
        state.messages.length > 0
      ) {
        hasAttemptedReactiveCompact = true;
        try {
          const compactResult = await compactMessages(state.messages, undefined, {
            systemPrompt: params.systemPrompt,
            model: params.model,
            force: true,
          });
          if (compactResult.didCompact) {
            state = {
              messages: [...compactResult.messages],
              turnCount: state.turnCount,
              aborted: false,
            };
            // Clear any partially-streamed text and reset token override.
            maxOutputTokensOverride = undefined;
            yield { type: "stream_restart", reason: "reactive_compact" };
            continue;
          }
        } catch {
          // Compaction itself failed — fall through and surface the original.
        }
      }

      yield { type: "error", error: streamError.error };
      yield { type: "turn_complete", reason: "model_error", turnCount: nextTurnCount };
      return {
        state: { ...state, turnCount: nextTurnCount },
        usage: totalUsage,
        lastCallUsage,
        reason: "model_error",
      };
    }

    // ─── Stage 27: max_output_tokens two-phase recovery ──────────────
    if (stopReason === "max_tokens") {
      // Phase 1 — silent escalation: retry the SAME request at 64K without
      // touching the message history. Fires once per truncation episode.
      if (maxOutputTokensOverride === undefined) {
        maxOutputTokensOverride = ESCALATED_MAX_TOKENS;
        yield { type: "stream_restart", reason: "max_tokens_escalation" };
        continue; // turnCount unchanged — same turn, higher cap
      }

      // Phase 2 — multi-turn continuation: commit the (truncated) assistant
      // output, then inject a recovery prompt asking the model to resume.
      if (maxOutputTokensRecoveryCount < MAX_OUTPUT_TOKENS_RECOVERY_LIMIT) {
        const truncatedAssistant: MessageParam = {
          role: "assistant",
          content: assistantContent as unknown as ContentBlockParam[],
        };
        state = {
          messages: [...state.messages, truncatedAssistant],
          turnCount: nextTurnCount,
          aborted: false,
        };
        yield { type: "assistant_message", message: truncatedAssistant };
        yield {
          type: "turn_usage",
          turnUsage: { ...lastCallUsage },
          cumulativeUsage: { ...totalUsage },
          turnCount: state.turnCount,
        };

        const recoveryMessage: MessageParam = {
          role: "user",
          content: MAX_OUTPUT_TOKENS_RECOVERY_PROMPT,
        };
        state = {
          messages: [...state.messages, recoveryMessage],
          turnCount: state.turnCount,
          aborted: false,
        };
        yield { type: "tool_result_message", message: recoveryMessage };

        maxOutputTokensRecoveryCount++;
        maxOutputTokensOverride = undefined; // let next attempt re-escalate
        continue;
      }
      // Recovery exhausted — fall through and treat the partial output as a
      // normal completed turn.
    }

    // Reset the escalation override before a normal (non-truncated) turn so
    // the next turn starts from the default cap.
    maxOutputTokensOverride = undefined;

    const assistantMessage: MessageParam = {
      role: "assistant",
      content: assistantContent as unknown as ContentBlockParam[],
    };
    const messagesWithAssistant = [...state.messages, assistantMessage];
    state = {
      messages: messagesWithAssistant,
      turnCount: nextTurnCount,
      aborted: false,
    };
    yield { type: "assistant_message", message: assistantMessage };
    // Per-turn usage event — let downstream consumers (notably
    // runChildAgent → subAgentProgressStore) update live counters
    // without having to wait for the loop's final return value.
    yield {
      type: "turn_usage",
      turnUsage: { ...lastCallUsage },
      cumulativeUsage: { ...totalUsage },
      turnCount: state.turnCount,
    };

    if (stopReason !== "tool_use") {
      // Scientific-review hold (main agent only). Independent of user
      // Stop hooks so a pending expert report is bounced once even when
      // no hooks are configured. Sub-agents never hold — they must
      // return to the parent.
      if (!params.subagentInfo && !reviewHoldFired) {
        const hold = scientificReviewStopHold(params.toolContext.sessionId ?? "default");
        if (hold) {
          reviewHoldFired = true;
          const continuationMessage: MessageParam = {
            role: "user",
            content: `[scientific-review-hold]\n${hold}`,
          };
          state = {
            messages: [...state.messages, continuationMessage],
            turnCount: state.turnCount,
            aborted: false,
          };
          yield { type: "tool_result_message", message: continuationMessage };
          continue;
        }
      }

      // ─── Stage 22: Stop hook ──────────────────────────────────────
      // Fire user-defined Stop hooks before the loop returns. A hook
      // can inject extra context that becomes a user message and
      // continues the loop ("not done yet — keep going"), or it can
      // just observe the final assistant message and emit telemetry.
      //
      // `stopHookFired` is the local equivalent of source's
      // `stop_hook_active` flag — once a Stop hook has caused us to
      // re-enter the loop, we skip the hook on the second pass so
      // misbehaving hooks can't trigger an infinite re-prompt cycle.
      //
      // Mirror: claude-code-source-code/src/utils/hooks.ts:executeStopHooks
      if (!stopHookFired) {
        const lastAssistantText = extractLastAssistantText(assistantContent);
        const stopOutcome = params.subagentInfo
          ? await runSubagentStopHooks({
              agentId: params.subagentInfo.agentId,
              agentType: params.subagentInfo.agentType,
              lastAssistantMessage: lastAssistantText,
              cwd: params.toolContext.cwd,
              signal: params.abortSignal,
            })
          : await runStopHooks({
              lastAssistantMessage: lastAssistantText,
              cwd: params.toolContext.cwd,
              signal: params.abortSignal,
            });

        const continuationText = stopOutcome.blockingError || stopOutcome.additionalContext;
        if (continuationText) {
          stopHookFired = true;
          const continuationMessage: MessageParam = {
            role: "user",
            content: `[stop-hook]\n${continuationText}`,
          };
          state = {
            messages: [...state.messages, continuationMessage],
            turnCount: state.turnCount,
            aborted: false,
          };
          yield { type: "tool_result_message", message: continuationMessage };
          continue;
        }
      }

      yield { type: "turn_complete", reason: "completed", turnCount: state.turnCount };
      return { state, usage: totalUsage, lastCallUsage, reason: "completed" };
    }

    const { toolResultsMessage, executions, permissionRequests } = await runTools(
      assistantContent,
      {
        ...params.toolContext,
        abortSignal: params.abortSignal,
      },
      {
        permissionMode: params.permissionMode,
        permissionSettings: params.permissionSettings,
        sessionPermissionRules: params.sessionPermissionRules,
        onPermissionRequest: params.onPermissionRequest,
        shouldAvoidPermissionPrompts: params.shouldAvoidPermissionPrompts,
        conversationMessages: state.messages,
        model: params.model,
      },
    );

    for (const request of permissionRequests) {
      yield { type: "permission_request", request };
    }

    for (const execution of executions) {
      yield {
        type: "tool_use_done",
        id: execution.toolUseId,
        name: execution.toolName,
        input: execution.toolInput,
        result: execution.result,
      };
    }

    state = {
      messages: [...state.messages, toolResultsMessage],
      turnCount: state.turnCount,
      aborted: false,
    };
    yield { type: "tool_result_message", message: toolResultsMessage };

    if (params.toolContext?.teammateIdentity) {
      const unread = await drainUnreadMessages(
        params.toolContext.teammateIdentity.agentName,
        params.toolContext.teammateIdentity.teamName,
      );
      if (unread.length > 0) {
        const mailboxAttachment = formatMailboxAttachment(unread);
        const mailboxMessage: MessageParam = {
          role: "user",
          content: mailboxAttachment,
        };
        state = {
          messages: [...state.messages, mailboxMessage],
          turnCount: state.turnCount,
          aborted: false,
        };
        yield { type: "tool_result_message", message: mailboxMessage };
      }
    }
  }

  yield { type: "turn_complete", reason: "max_turns", turnCount: state.turnCount };
  return {
    state,
    usage: totalUsage,
    lastCallUsage,
    reason: "max_turns",
  };
}

export { runTools } from "./agenticLoop/toolExecution.js";
export type {
  AgenticLoopEvent,
  AgenticLoopResult,
  LoopState,
  LoopTerminationReason,
  QueryParams,
  RunToolsOptions,
  ToolExecutionResult,
} from "./agenticLoop/types.js";
