import type Anthropic from "@anthropic-ai/sdk";
import type { MessageParam } from "@anthropic-ai/sdk/resources/messages.js";
import type {
  PermissionDecision,
  PermissionMode,
  PermissionRequest,
  PermissionRuleSet,
  PermissionSettings,
} from "../../permissions/permissions.js";
import type { QuerySource } from "../../services/api/withRetry.js";
import type { ToolContext, ToolResult } from "../../tools/Tool.js";
import type { Usage } from "../../types/message.js";
import type { TokenWarningResult } from "../../context/autoCompact.js";

export type LoopTerminationReason =
  "completed" | "aborted" | "model_error" | "max_turns" | "blocking_limit";

export interface LoopState {
  messages: MessageParam[];
  turnCount: number;
  aborted: boolean;
}

export interface ToolExecutionResult {
  toolUseId: string;
  toolName: string;
  toolInput: Record<string, unknown>;
  result: ToolResult;
}

export type AgenticLoopEvent =
  | { type: "text"; text: string }
  | { type: "thinking_start" }
  | { type: "thinking_delta"; thinking: string }
  | { type: "thinking_done"; thinking: string; signature?: string }
  | { type: "redacted_thinking"; data: string }
  | { type: "tool_use_start"; id: string; name: string }
  | { type: "permission_request"; request: PermissionRequest }
  | {
      type: "tool_use_done";
      id: string;
      name: string;
      input: Record<string, unknown>;
      result: ToolResult;
    }
  | { type: "assistant_message"; message: MessageParam }
  | { type: "tool_result_message"; message: MessageParam }
  | { type: "turn_complete"; reason: LoopTerminationReason; turnCount: number }
  | { type: "token_warning"; warning: TokenWarningResult }
  | {
      /**
       * Stage 27: surfaced while the API layer is backing off before
       * re-issuing a request after a transient failure (429 / 5xx / network).
       * Lets the UI show "Retrying in Xs… (attempt N/M)".
       */
      type: "api_retry";
      attempt: number;
      maxRetries: number;
      delayMs: number;
      message: string;
    }
  | {
      /**
       * Stage 27: the loop is about to re-run the current turn from scratch —
       * either after a silent max_tokens escalation to 64K, or after a
       * reactive compaction triggered by a prompt-too-long error. The UI uses
       * this to clear any partially-streamed text so the re-run renders
       * cleanly instead of concatenating onto the truncated output.
       */
      type: "stream_restart";
      reason: "max_tokens_escalation" | "reactive_compact";
    }
  | {
      /**
       * Emitted right after the per-turn streaming API call resolves and
       * the loop has folded the response usage into its running totals.
       * `turnUsage` is just this turn's usage; `cumulativeUsage` is
       * everything spent in this `query()` invocation so far.
       *
       * The parent QueryEngine has its own `usage_updated` event for the
       * top-level loop's bookkeeping; this one exists so sub-agent
       * runners (`runChildAgent`) can publish live token counts to the
       * UI store while the sub-agent is still mid-flight, mirroring
       * Claude Code's per-agent "28.0k tokens" line.
       */
      type: "turn_usage";
      turnUsage: Usage;
      cumulativeUsage: Usage;
      turnCount: number;
    }
  | { type: "error"; error: Error };

export interface AgenticLoopResult {
  state: LoopState;
  usage: Usage;
  lastCallUsage: Usage;
  reason: LoopTerminationReason;
}

export interface QueryParams {
  messages: MessageParam[];
  systemPrompt?: string;
  tools?: Anthropic.Tool[];
  /** Dynamic tool list getter — called on each API iteration to reflect mode changes. */
  getTools?: () => Anthropic.Tool[];
  model: string;
  abortSignal?: AbortSignal;
  toolContext: ToolContext;
  maxTurns?: number;
  /**
   * Stage 27: foreground (user waiting) vs background (sub-agent / summary).
   * Threaded into the streaming layer so 529 capacity overloads are retried
   * for foreground turns and dropped fast for background ones. Defaults to
   * foreground when unset.
   */
  querySource?: QuerySource;
  permissionMode?: PermissionMode;
  permissionSettings?: PermissionSettings;
  sessionPermissionRules?: PermissionRuleSet;
  onPermissionRequest?: (request: PermissionRequest) => Promise<PermissionDecision>;
  /**
   * Headless flag — mirrors source's
   * `toolPermissionContext.shouldAvoidPermissionPrompts` from
   * claude-code-source-code/src/tools/AgentTool/runAgent.ts:436-451.
   *
   * When true, any tool call that resolves to `behavior: "ask"` is
   * auto-denied WITHOUT invoking `onPermissionRequest`. We keep
   * `onPermissionRequest` plumbed through (parity with source's
   * `canUseTool` forwarding) but the agentic loop short-circuits
   * before it can fire, with a richer denial message that gives the
   * model workaround guidance instead of "user rejected".
   *
   * Set to true for backgrounded sub-agents (no UI to ask), or any
   * future "non-interactive" execution context.
   */
  shouldAvoidPermissionPrompts?: boolean;
  /**
   * Stage 22: when set, the loop fires SubagentStop hooks (with the
   * supplied id + type) instead of Stop hooks at the end of the
   * conversation. Mirrors source's
   *   `const hookEvent = subagentId ? 'SubagentStop' : 'Stop'`
   * in utils/hooks.ts:executeStopHooks. The top-level main agent
   * leaves this undefined; runChildAgent + runAsyncAgent pass their
   * own id + type so SubagentStop hooks fire per-agent.
   */
  subagentInfo?: { agentId: string; agentType: string };
}

export interface RunToolsOptions {
  permissionMode?: PermissionMode;
  permissionSettings?: PermissionSettings;
  sessionPermissionRules?: PermissionRuleSet;
  onPermissionRequest?: (request: PermissionRequest) => Promise<PermissionDecision>;
  /** See RunQueryParams.shouldAvoidPermissionPrompts. */
  shouldAvoidPermissionPrompts?: boolean;
  /**
   * Conversation so far (before the current tool-use action). Threaded into
   * `checkPermission` so the Auto Mode classifier can infer user intent.
   * Stage 1: passed through but not yet consumed by the permission engine.
   */
  conversationMessages?: MessageParam[];
  /** Active model handle, forwarded to the Auto Mode classifier. */
  model?: string;
}
