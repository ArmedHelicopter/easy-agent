/**
 * turnPipeline.ts — the actual "run one model turn" body, extracted from
 * QueryEngine.submitInternal. Runs SessionStart/UserPromptSubmit hooks,
 * compaction + token warnings, plan-mode attachment injection, pending
 * notification drain, the ultrathink keyword, image attachment, and finally
 * the agentic loop. Behavior is unchanged from the pre-split implementation.
 */

import type { MessageParam } from "@anthropic-ai/sdk/resources/messages.js";
import { query, type LoopTerminationReason } from "../agenticLoop.js";
import type { PermissionMode } from "../../permissions/permissions.js";
import { buildSystemPrompt, renderSystemPrompt } from "../../context/systemPrompt.js";
import { compactMessages } from "../../context/compaction.js";
import { autoCompactIfNeeded, calculateTokenWarningState } from "../../context/autoCompact.js";
import { tokenCountWithEstimation } from "../../utils/tokens.js";
import { fileHistoryMakeSnapshot } from "../../session/fileHistory.js";
import { getToolsApiParams } from "../../tools/index.js";
import { buildUserMessageContent } from "../attachImages.js";
import type { ToolContext } from "../../tools/Tool.js";
import { getPlanFilePath, planExists as checkPlanExists } from "../../context/plans.js";
import { getPlanModeAttachment, getPlanModeExitAttachment } from "../../context/planAttachments.js";
import { drainPendingNotifications } from "../../state/notificationStore.js";
import { getActiveTeam } from "../../state/teamContext.js";
import { drainUnreadMessages, formatMailboxAttachment } from "../../utils/teammateMailbox.js";
import { TEAM_LEAD_NAME } from "../../utils/teamHelpers.js";
import { hasUltrathinkKeyword, ULTRATHINK_META_MESSAGE } from "../../utils/thinking.js";
import { runSessionStartHooks, runUserPromptSubmitHooks } from "../../hooks/index.js";
import type { QueryEngineEvent } from "./types.js";
import type { TurnContext } from "./turnContext.js";

export async function* runTurn(
  ctx: TurnContext,
  trimmed: string,
): AsyncGenerator<QueryEngineEvent, { handled: boolean; reason?: LoopTerminationReason }> {
  // ─── Stage 26: open the file-history snapshot for this turn ─────
  // Fire at turn start (before any edit) so the snapshot bound to this
  // turn's id captures the filesystem state *before* the model's edits;
  // fileHistoryTrackEdit (in the loop) then attaches pre-edit backups to
  // it, and `/rewind` to this id undoes the whole turn. Best-effort: a
  // null id (shouldn't happen — beginUserTurn runs first) is backfilled.
  if (!ctx.getCurrentMessageId()) ctx.beginUserTurn();
  await fileHistoryMakeSnapshot(ctx.getCurrentMessageId()!);

  const sciState = ctx.getToolContext().sessionScientificState;
  if (sciState && trimmed) {
    const { ingestScientificPaths } = await import("../../services/scientific/sessionState.js");
    await ingestScientificPaths(sciState, trimmed);
  }

  // ─── Stage 22: SessionStart hook (one-shot per process) ─────────
  // Source fires SessionStart from the bootstrap path; we delay
  // until the user's first submit so the hook can't block CLI
  // startup if it's slow / broken. The hook's additionalContext
  // gets prepended to the conversation as a hidden "[session-start]"
  // user message — the model sees it before the actual user prompt.
  if (!ctx.getSessionStartHooksFired()) {
    ctx.setSessionStartHooksFired(true);
    const startOutcome = await runSessionStartHooks({
      source: ctx.getMessages().length === 0 ? "startup" : "resume",
      cwd: ctx.cwd,
    });
    const startCtx = startOutcome.additionalContext;
    if (startCtx) {
      const startMessage: MessageParam = {
        role: "user",
        content: `[session-start]\n${startCtx}`,
      };
      ctx.setMessages([...ctx.getMessages(), startMessage]);
      yield { type: "messages_updated", messages: [...ctx.getMessages()] };
    }
    if (startOutcome.systemMessage) {
      yield {
        type: "command",
        kind: "info",
        message: `[SessionStart hook] ${startOutcome.systemMessage}`,
      };
    }
  }

  // ─── Stage 22: UserPromptSubmit hook ───────────────────────────
  // Source fires UserPromptSubmit RIGHT BEFORE the prompt becomes
  // a user message. The hook can:
  //   - inject additionalContext (prepended to the user's prompt)
  //   - block the prompt outright (decision: "block" / exit 2)
  // We honor both. Skipping when `trimmed` is empty because empty
  // calls are the background-notification drain path — there's no
  // user prompt to feed the hook.
  let promptToSubmit = trimmed;
  if (trimmed.length > 0) {
    const userOutcome = await runUserPromptSubmitHooks({
      prompt: trimmed,
      cwd: ctx.cwd,
    });
    if (userOutcome.blockingError) {
      yield {
        type: "command",
        kind: "error",
        message: `[UserPromptSubmit hook blocked] ${userOutcome.blockingError}`,
      };
      return { handled: true };
    }
    if (userOutcome.additionalContext) {
      promptToSubmit = `[user-context]\n${userOutcome.additionalContext}\n\n${trimmed}`;
    }
    if (userOutcome.systemMessage) {
      yield {
        type: "command",
        kind: "info",
        message: `[UserPromptSubmit hook] ${userOutcome.systemMessage}`,
      };
    }
  }

  const previewSystemParts = await buildSystemPrompt({
    cwd: ctx.cwd,
    userQuery: promptToSubmit,
  });
  const previewSystemPrompt = renderSystemPrompt(previewSystemParts);

  // Only run compaction when there's meaningful conversation history
  if (ctx.getMessages().length > 0) {
    // Micro-compact old tool results first
    const microResult = await compactMessages(ctx.getMessages(), undefined, {
      usage: ctx.getLastCallUsage(),
      usageAnchorIndex: ctx.getUsageAnchorIndex(),
      systemPrompt: previewSystemPrompt,
      model: ctx.getActiveModel(),
    });
    if (microResult.didMicroCompact || microResult.didCompact) {
      ctx.setMessages(microResult.messages);
      ctx.invalidateUsageAnchor();
      yield { type: "messages_updated", messages: [...ctx.getMessages()] };
      yield {
        type: "compacted",
        summary: microResult.summary,
        trigger: microResult.didCompact ? "auto" : "micro",
      };
    }

    // Auto-compact with circuit breaker if still over threshold
    const { result: autoResult, didAutoCompact } = await autoCompactIfNeeded(
      ctx.getMessages(),
      ctx.getActiveModel(),
      {
        usage: ctx.getLastCallUsage(),
        usageAnchorIndex: ctx.getUsageAnchorIndex(),
        systemPrompt: previewSystemPrompt,
      },
    );
    if (didAutoCompact) {
      ctx.setMessages(autoResult.messages);
      ctx.invalidateUsageAnchor();
      yield { type: "messages_updated", messages: [...ctx.getMessages()] };
      yield { type: "compacted", summary: autoResult.summary, trigger: "auto" };
    }

    // Emit token warning if approaching limits
    const estimatedTokens = tokenCountWithEstimation(ctx.getMessages(), {
      usage: ctx.getLastCallUsage(),
      usageAnchorIndex: ctx.getUsageAnchorIndex(),
      systemPrompt: previewSystemPrompt,
    });
    const warningState = calculateTokenWarningState(estimatedTokens, ctx.getActiveModel());
    if (warningState.state !== "normal") {
      yield { type: "token_warning", warning: warningState };
    }
  }

  // Inject plan mode attachments as user messages (before user input)
  if (ctx.getPermissionMode() === "plan") {
    const planAttachment = getPlanModeAttachment(ctx.getMessages(), getPlanFilePath());
    if (planAttachment) {
      ctx.setMessages([...ctx.getMessages(), planAttachment]);
    }
  } else if (ctx.getNeedsPlanModeExitAttachment()) {
    ctx.setNeedsPlanModeExitAttachment(false);
    const exists = await checkPlanExists();
    const exitAttachment = getPlanModeExitAttachment(getPlanFilePath(), exists);
    ctx.setMessages([...ctx.getMessages(), exitAttachment]);
  }

  // Stage 20: drain any pending background-agent notifications BEFORE
  // the user message. The model will see them as system-side user
  // messages tagged `[task-notification]` so it can react ("oh the
  // background reviewer finished — let me look at its output") before
  // tackling the actual user prompt.
  //
  // Source reference: claude-code-source-code/src/utils/queueProcessor.ts
  //   `processQueueIfReady` drains task-notification entries between
  //   turns and calls `enqueueUserOrSystemMessage` to inject them.
  const pendingNotifs = drainPendingNotifications();
  for (const notif of pendingNotifs) {
    const notifMessage: MessageParam = {
      role: "user",
      content: `[task-notification]\n${notif.text}`,
    };
    ctx.setMessages([...ctx.getMessages(), notifMessage]);
  }
  if (pendingNotifs.length > 0) {
    yield { type: "messages_updated", messages: [...ctx.getMessages()] };
  }

  // Drain teammate messages for team lead inbox if an active team exists
  const activeTeam = getActiveTeam();
  if (activeTeam) {
    const unread = await drainUnreadMessages(TEAM_LEAD_NAME, activeTeam.teamName);
    if (unread.length > 0) {
      const mailboxAttachment = formatMailboxAttachment(unread);
      const leadMailboxMessage: MessageParam = {
        role: "user",
        content: mailboxAttachment,
      };
      ctx.setMessages([...ctx.getMessages(), leadMailboxMessage]);
      yield { type: "messages_updated", messages: [...ctx.getMessages()] };
    }
  }

  // ─── Stage 34: ultrathink keyword ──────────────────────────────
  // When the user prompt contains the whole-word keyword "ultrathink",
  // inject a hidden meta user message asking the model for high reasoning
  // effort. Mirrors source's ultrathink_effort branch: it does NOT change
  // the thinking budget — it only nudges effort via a meta message. The
  // marker prefix keeps it out of the human-visible transcript.
  if (promptToSubmit.length > 0 && hasUltrathinkKeyword(promptToSubmit)) {
    const ultrathinkMessage: MessageParam = {
      role: "user",
      content: `[ultrathink]\n${ULTRATHINK_META_MESSAGE}`,
    };
    ctx.setMessages([...ctx.getMessages(), ultrathinkMessage]);
  }

  // Stage 20: when this turn was triggered by a background-agent
  // notification (no real user input), skip appending an empty user
  // message — the notification(s) we just drained ARE the user-side
  // input for the model. The Anthropic API also rejects empty
  // user-content blocks, so this guard is correctness, not just hygiene.
  if (promptToSubmit.length > 0) {
    // Attach any `@image.png` references as real image blocks so the model
    // can see them. Falls back to a plain string when there are none.
    const built = await buildUserMessageContent(promptToSubmit, ctx.cwd);
    // Image feedback is transient and must NOT seize the screen: emit it as a
    // non-blocking notice (vs. a `command` panel, which pins above the input
    // and hides it until Esc).
    for (const err of built.errors) {
      yield { type: "notice", tone: "error", title: "Image", body: err };
    }
    if (built.attached.length > 0) {
      const names = built.attached.map((a) => a.ref).join(", ");
      yield { type: "notice", tone: "info", title: "Image attached", body: names };
    }
    const userMessage: MessageParam = {
      role: "user",
      content: built.content as MessageParam["content"],
    };
    ctx.setMessages([...ctx.getMessages(), userMessage]);
    yield { type: "messages_updated", messages: [...ctx.getMessages()] };
  }

  const abortController = new AbortController();
  ctx.setAbortController(abortController);

  try {
    const systemParts = previewSystemParts;
    const systemPrompt = renderSystemPrompt(systemParts);
    const enrichedToolContext: ToolContext = {
      ...ctx.getToolContext(),
      abortSignal: abortController.signal,
      setPermissionMode: (mode: string) => ctx.setPermissionMode(mode as PermissionMode),
      getPermissionMode: () => ctx.getPermissionMode(),
      addSessionAllowRules: (rules: string[]) => ctx.addSessionAllowRules(rules),
      // Sub-agent spawning support (stage 19): expose the parent's
      // permission infrastructure + active model so the AgentTool can
      // hand them to runChildAgent. Tools other than Agent ignore
      // these fields.
      permissionSettings: ctx.getPermissionSettings(),
      sessionPermissionRules: ctx.getSessionPermissionRules(),
      onPermissionRequest: ctx.getOnPermissionRequest(),
      defaultModel: ctx.getActiveModel(),
      // Stage 26: the active turn id, so the loop can back up files
      // (fileHistoryTrackEdit) before Edit/Write run.
      messageId: ctx.getCurrentMessageId() ?? undefined,
    };

    const loop = query({
      messages: [...ctx.getMessages()],
      systemPrompt,
      getTools: () => getToolsApiParams(ctx.getPermissionMode()),
      model: ctx.getActiveModel(),
      abortSignal: abortController.signal,
      toolContext: enrichedToolContext,
      permissionMode: ctx.getPermissionMode(),
      permissionSettings: ctx.getPermissionSettings(),
      sessionPermissionRules: ctx.getSessionPermissionRules(),
      onPermissionRequest: ctx.getOnPermissionRequest(),
    });

    while (true) {
      const { value, done } = await loop.next();
      if (done) {
        ctx.setMessages(value.state.messages);
        const currentUsage = ctx.getTotalUsage();
        ctx.setTotalUsage({
          input_tokens: currentUsage.input_tokens + value.usage.input_tokens,
          output_tokens: currentUsage.output_tokens + value.usage.output_tokens,
          cache_creation_input_tokens:
            (currentUsage.cache_creation_input_tokens ?? 0) +
            (value.usage.cache_creation_input_tokens ?? 0),
          cache_read_input_tokens:
            (currentUsage.cache_read_input_tokens ?? 0) +
            (value.usage.cache_read_input_tokens ?? 0),
        });
        ctx.setLastCallUsage({ ...value.lastCallUsage });
        ctx.setUsageAnchorIndex(ctx.getMessages().length > 0 ? ctx.getMessages().length - 1 : -1);
        yield { type: "messages_updated", messages: [...ctx.getMessages()] };
        yield {
          type: "usage_updated",
          totalUsage: { ...ctx.getTotalUsage() },
          turnUsage: { ...value.usage },
          lastCallUsage: { ...value.lastCallUsage },
        };
        return { handled: true, reason: value.reason };
      }

      yield value;

      switch (value.type) {
        case "assistant_message":
        case "tool_result_message":
          ctx.setMessages([...ctx.getMessages(), value.message]);
          yield { type: "messages_updated", messages: [...ctx.getMessages()] };
          break;
        default:
          break;
      }
    }
  } finally {
    ctx.setAbortController(null);
    // Stage 23: drop any per-turn model override so the next prompt
    // reverts to the session/default model.
    ctx.setTurnModelOverride(null);
  }
}
