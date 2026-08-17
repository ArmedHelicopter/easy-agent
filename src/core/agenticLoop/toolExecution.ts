import * as path from "node:path";
import type { ContentBlockParam, MessageParam } from "@anthropic-ai/sdk/resources/messages.js";
import {
  checkPermission,
  type PermissionDecision,
  type PermissionMode,
  type PermissionRequest,
} from "../../permissions/permissions.js";
import { findToolByName } from "../../tools/index.js";
import { truncateToolResult, type ToolContext, type ToolResult } from "../../tools/Tool.js";
import { appendTextToContent, prependTextToContent } from "../../tools/contentBlocks.js";
import {
  activateConditionalSkillsForPaths,
  extractToolFilePaths,
} from "../../services/skills/conditional.js";
import { fileHistoryTrackEdit } from "../../session/fileHistory.js";
import { setToolStatus } from "../../state/toolStatusStore.js";
import { runPreToolUseHooks, runPostToolUseHooks } from "../../hooks/index.js";
import type { ContentBlock, ToolUseBlock } from "../../types/message.js";
import type { RunToolsOptions, ToolExecutionResult } from "./types.js";

/**
 * Maximum number of concurrency-safe tools to run in parallel within a
 * single batch. Mirrors source's `getMaxToolUseConcurrency()` (default
 * 10) — high enough to amortize a fan-out across many sub-agents,
 * low enough that the OS doesn't choke on subprocess explosions.
 */
const MAX_TOOL_USE_CONCURRENCY = 10;

/**
 * Build the denial message used when a backgrounded sub-agent (or any
 * other headless context) hits an "ask" rule. The body mirrors source's
 * `DONT_ASK_REJECT_MESSAGE` + `DENIAL_WORKAROUND_GUIDANCE` from
 * claude-code-source-code/src/utils/messages.ts:227-240:
 *
 *   - Tell the model WHY it was denied (no UI), so it doesn't keep
 *     retrying with the same tool.
 *   - Tell it what it CAN do (try alternative tools) — but not in
 *     malicious / bypass-the-intent ways.
 *   - Tell it to STOP and report back when the capability is essential.
 *
 * Compressed to a couple of sentences to keep the tool_result lean —
 * source's message is verbose because it has to cover hooks, classifier
 * fallback, and policy escalation paths we don't have here.
 */
function buildHeadlessDenialMessage(toolName: string): string {
  return (
    `Permission to use ${toolName} has been denied: this sub-agent is ` +
    `running in the background and cannot prompt the user for approval. ` +
    `You may attempt to accomplish this action with other tools that don't ` +
    `require approval, but do NOT try to bypass the denial in ways that ` +
    `defeat its intent. If this capability is essential to complete the ` +
    `task, STOP and report the blocked action in your final summary so the ` +
    `user can either pre-approve the tool or run the task in the foreground.`
  );
}

interface ToolBatch {
  isConcurrencySafe: boolean;
  blocks: ToolUseBlock[];
}

/**
 * Partition the assistant's tool_use blocks into ordered batches.
 *
 * Mirrors source's `partitionToolCalls` in
 * claude-code-source-code/src/services/tools/toolOrchestration.ts:91 —
 * consecutive concurrency-safe blocks coalesce into one parallel
 * batch; everything else becomes its own singleton batch (which the
 * runner will execute serially).
 *
 * Crucially we MUST keep the original block order across batches so
 * the `executions` array we hand back, and therefore the
 * `tool_use_done` events the agentic loop yields, line up with the
 * order the model's tool_use blocks appeared in the assistant message
 * (the API also requires tool_results to follow that order).
 */
function partitionToolCalls(blocks: ToolUseBlock[]): ToolBatch[] {
  const batches: ToolBatch[] = [];
  for (const block of blocks) {
    const tool = findToolByName(block.name);
    const safe = !!tool?.isConcurrencySafe?.((block.input as Record<string, unknown>) ?? {});
    const last = batches[batches.length - 1];
    if (safe && last?.isConcurrencySafe) {
      last.blocks.push(block);
    } else {
      batches.push({ isConcurrencySafe: safe, blocks: [block] });
    }
  }
  return batches;
}

interface RunOneToolReturn {
  execution: ToolExecutionResult;
  permissionRequest?: PermissionRequest;
}

/**
 * Run one tool_use block end-to-end: name lookup, permission check,
 * the actual `tool.call()`, and result truncation. Pure of any
 * mutation outside its return value — the caller is responsible for
 * stitching the per-block results into the final `executions` /
 * `toolResults` / `permissionRequests` arrays in the correct order.
 *
 * Extracted from the old monolithic `runTools` body so that batches
 * of concurrency-safe blocks can be fanned out via `Promise.all`
 * without duplicating the permission + truncation + activation logic.
 */
async function runOneToolBlock(
  block: ToolUseBlock,
  context: ToolContext,
  options: RunToolsOptions,
): Promise<RunOneToolReturn> {
  const toolInput = (block.input as Record<string, unknown>) ?? {};
  const tool = findToolByName(block.name);
  if (!tool) {
    const result: ToolResult = {
      content: `Error: Unknown tool "${block.name}"`,
      isError: true,
    };
    return {
      execution: { toolUseId: block.id, toolName: block.name, toolInput, result },
    };
  }

  try {
    // ─── Stage 22: PreToolUse hooks ────────────────────────────────
    // Fire user-defined PreToolUse hooks BEFORE the permission check.
    // A hook can:
    //   - veto the tool call (blockingError → result becomes an error)
    //   - override the permission decision (allow / ask / deny)
    //   - inject additionalContext that we prepend to the tool_result
    //
    // Mirrors source's order in
    //   claude-code-source-code/src/services/tools/toolHooks.ts:runPreToolUseHooks
    // which is called from `runToolWithPermissions` BEFORE `checkPermission`.
    const preOutcome = await runPreToolUseHooks({
      toolName: block.name,
      toolInput,
      toolUseId: block.id,
      cwd: context.cwd,
      signal: context.abortSignal,
    });

    if (preOutcome.blockingError) {
      const reason = preOutcome.blockingError;
      const result: ToolResult = {
        content: `Blocked by PreToolUse hook: ${reason}`,
        isError: true,
      };
      return {
        execution: { toolUseId: block.id, toolName: block.name, toolInput, result },
      };
    }

    const liveMode = context.getPermissionMode?.() as PermissionMode | undefined;
    const effectiveMode = liveMode ?? options.permissionMode;
    // Auto mode runs the safety classifier INSIDE checkPermission — surface
    // that to the card as "classifier checking…" while it's in flight.
    if (effectiveMode === "auto") {
      setToolStatus(block.id, "classifier");
    }
    let permission = await checkPermission({
      tool,
      input: toolInput,
      cwd: context.cwd,
      mode: effectiveMode,
      settings: options.permissionSettings,
      sessionRules: options.sessionPermissionRules,
      messages: options.conversationMessages,
      model: options.model,
    });

    // PreToolUse hook resolution with strict fail-closed precedence (DEF-22):
    // 1. Hook denial always denies.
    // 2. Existing hard denial (RBAC / deny rules / plan mode) can NEVER be overridden by hook allow.
    // 3. Hook allow only upgrades 'ask' to 'allow' if not hard-denied.
    // 4. Hook ask downgrades 'allow' to 'ask'.
    if (preOutcome.permissionBehavior === "deny") {
      permission = {
        ...permission,
        behavior: "deny",
        reason: preOutcome.permissionDecisionReason || "Denied by PreToolUse hook",
      };
    } else if (permission.behavior !== "deny") {
      if (preOutcome.permissionBehavior === "allow") {
        permission = {
          ...permission,
          behavior: "allow",
          reason: preOutcome.permissionDecisionReason || "Allowed by PreToolUse hook",
        };
      } else if (preOutcome.permissionBehavior === "ask") {
        permission = {
          ...permission,
          behavior: "ask",
          reason: preOutcome.permissionDecisionReason || "PreToolUse hook requested approval",
        };
      }
    }

    if (permission.behavior === "deny") {
      const result: ToolResult = {
        content: `Permission denied for ${block.name}: ${permission.reason}`,
        isError: true,
      };
      return {
        execution: { toolUseId: block.id, toolName: block.name, toolInput, result },
      };
    }

    let surfacedRequest: PermissionRequest | undefined;
    if (permission.behavior === "ask") {
      surfacedRequest = permission.request;

      // Headless short-circuit (source-aligned):
      //   claude-code-source-code/src/utils/permissions/permissions.ts:929-940
      //   When toolPermissionContext.shouldAvoidPermissionPrompts is on,
      //   the source skips the user prompt and auto-denies (after running
      //   permission hooks if any are configured). Easy Agent has no
      //   hooks system, so we go straight to deny — but with a richer
      //   message modelled on source's DONT_ASK_REJECT_MESSAGE so the
      //   model knows WHY and what to do next.
      //
      // We deliberately do NOT call options.onPermissionRequest here.
      // It may still be plumbed through (parity with source's canUseTool
      // forwarding) but invoking it from a backgrounded sub-agent would
      // pop a prompt in the parent's UI — see agentTool.ts for the long
      // list of failure modes that causes.
      let decision: PermissionDecision;
      if (options.shouldAvoidPermissionPrompts === true) {
        decision = "deny";
      } else {
        // Mark this specific card as blocked on the user's approval so the
        // UI can show "Waiting for permission…" on it (not just the prompt).
        setToolStatus(block.id, "waiting-permission");
        decision = options.onPermissionRequest
          ? await options.onPermissionRequest(permission.request)
          : "deny";
      }

      if (decision === "deny") {
        const denialMessage =
          options.shouldAvoidPermissionPrompts === true
            ? buildHeadlessDenialMessage(block.name)
            : `Permission denied for ${block.name}.`;
        const result: ToolResult = {
          content: denialMessage,
          isError: true,
        };
        return {
          execution: { toolUseId: block.id, toolName: block.name, toolInput, result },
          permissionRequest: surfacedRequest,
        };
      }

      if (decision === "allow_always") {
        const allowRules = options.sessionPermissionRules?.allow;
        if (allowRules && !allowRules.includes(permission.request.ruleHint)) {
          allowRules.push(permission.request.ruleHint);
        }
      }
    }

    // Stamp the tool_use id onto the per-call context so tools that
    // need to publish out-of-band updates (currently just AgentTool's
    // sub-agent progress store) can correlate their events back to
    // the right tool-call card in the UI.
    const callContext: ToolContext = { ...context, toolUseId: block.id };

    // ─── Stage 26: file-history track-edit (before the mutation) ──────
    // Back up the pre-edit content of any file Write/Edit is about to
    // change, so /rewind can restore it. Runs before tool.call so the
    // backup reflects the original content. Best-effort & non-blocking on
    // failure (handled inside fileHistoryTrackEdit).
    if (
      context.messageId &&
      (block.name === "Write" || block.name === "Edit" || block.name === "MultiEdit")
    ) {
      const fp = toolInput["file_path"];
      if (typeof fp === "string" && fp) {
        const absPath = path.isAbsolute(fp) ? fp : path.resolve(context.cwd, fp);
        await fileHistoryTrackEdit(absPath, context.messageId);
      }
    }

    // Permission cleared (or never needed) — the tool is now executing.
    setToolStatus(block.id, "running");
    const rawResult = await tool.call(toolInput, callContext);
    let result: ToolResult = {
      ...rawResult,
      content: truncateToolResult(rawResult.content, tool.maxResultSizeChars),
    };

    // ─── Stage 22: PostToolUse hooks ─────────────────────────────────
    // Fire AFTER the tool executes. Two effects:
    //   - additionalContext  → appended to the tool_result the model sees
    //   - blockingError      → wraps the result with an error attachment
    //
    // We pass the raw (untruncated) response so hooks can introspect it;
    // the truncation applied above is purely for the model's prompt size.
    const postOutcome = await runPostToolUseHooks({
      toolName: block.name,
      toolInput,
      toolResponse: rawResult,
      toolUseId: block.id,
      cwd: context.cwd,
      signal: context.abortSignal,
    });
    if (postOutcome.additionalContext) {
      const sep = "\n\n[PostToolUse hook]\n";
      result = {
        ...result,
        content: appendTextToContent(result.content, sep + postOutcome.additionalContext),
      };
    }
    if (postOutcome.blockingError) {
      const blocked = `[PostToolUse hook blocked]\n${postOutcome.blockingError}`;
      result = {
        ...result,
        // On an already-errored result we append the block reason; on a
        // previously-successful result the block reason replaces the output.
        content: result.isError ? appendTextToContent(result.content, `\n\n${blocked}`) : blocked,
        isError: true,
      };
    }

    if (!result.isError) {
      const filePaths = extractToolFilePaths(block.name, toolInput);
      if (filePaths.length > 0) {
        activateConditionalSkillsForPaths(filePaths, context.cwd);
      }
    }

    if (preOutcome.additionalContext) {
      const sep = "\n\n[PreToolUse hook]\n";
      result = {
        ...result,
        content: prependTextToContent(result.content, preOutcome.additionalContext + sep),
      };
    }

    return {
      execution: { toolUseId: block.id, toolName: block.name, toolInput, result },
      ...(surfacedRequest ? { permissionRequest: surfacedRequest } : {}),
    };
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? (error.stack ?? error.message) : String(error);
    const result: ToolResult = {
      content: `Error: ${errorMessage}`,
      isError: true,
    };
    return {
      execution: { toolUseId: block.id, toolName: block.name, toolInput, result },
    };
  }
}

/**
 * Run an array of concurrency-safe blocks in parallel, capped at
 * `MAX_TOOL_USE_CONCURRENCY` simultaneous invocations. Promise.all
 * preserves input order in the resolved array, so the caller can
 * re-thread the results into the global `executions` order without
 * extra bookkeeping.
 *
 * For batches smaller than the cap we just `Promise.all`; only the
 * (rare) overflow case spins through chunks. This avoids a surprise
 * dependency on `p-limit` for the common path.
 */
async function runBlocksConcurrently(
  blocks: ToolUseBlock[],
  context: ToolContext,
  options: RunToolsOptions,
): Promise<RunOneToolReturn[]> {
  if (blocks.length <= MAX_TOOL_USE_CONCURRENCY) {
    return Promise.all(blocks.map((b) => runOneToolBlock(b, context, options)));
  }
  const out: RunOneToolReturn[] = [];
  for (let i = 0; i < blocks.length; i += MAX_TOOL_USE_CONCURRENCY) {
    const chunk = blocks.slice(i, i + MAX_TOOL_USE_CONCURRENCY);
    const settled = await Promise.all(chunk.map((b) => runOneToolBlock(b, context, options)));
    out.push(...settled);
  }
  return out;
}

export async function runTools(
  contentBlocks: ContentBlock[],
  context: ToolContext,
  options: RunToolsOptions = {},
): Promise<{
  toolResultsMessage: MessageParam;
  executions: ToolExecutionResult[];
  permissionRequests: PermissionRequest[];
}> {
  const toolUseBlocks = contentBlocks.filter(
    (block): block is ToolUseBlock => block.type === "tool_use",
  );

  const executions: ToolExecutionResult[] = [];
  const permissionRequests: PermissionRequest[] = [];

  for (const batch of partitionToolCalls(toolUseBlocks)) {
    const results =
      batch.isConcurrencySafe && batch.blocks.length > 1
        ? await runBlocksConcurrently(batch.blocks, context, options)
        : await runBlocksSerially(batch.blocks, context, options);
    for (const r of results) {
      executions.push(r.execution);
      if (r.permissionRequest) permissionRequests.push(r.permissionRequest);
    }
  }

  // Build the final tool_results message in the same order as the
  // original tool_use blocks — the API requires this strict pairing.
  const toolResults = executions.map((e) => ({
    type: "tool_result" as const,
    tool_use_id: e.toolUseId,
    content: e.result.content,
    ...(e.result.isError ? { is_error: true } : {}),
  }));

  return {
    toolResultsMessage: { role: "user", content: toolResults as unknown as ContentBlockParam[] },
    executions,
    permissionRequests,
  };
}

/**
 * Run blocks one-after-the-other. Used for unsafe batches (Write/Edit/
 * Bash/etc.) where interleaving could corrupt shared state, or for
 * any singleton batch that didn't qualify for parallel execution.
 */
async function runBlocksSerially(
  blocks: ToolUseBlock[],
  context: ToolContext,
  options: RunToolsOptions,
): Promise<RunOneToolReturn[]> {
  const out: RunOneToolReturn[] = [];
  for (const b of blocks) {
    out.push(await runOneToolBlock(b, context, options));
  }
  return out;
}
