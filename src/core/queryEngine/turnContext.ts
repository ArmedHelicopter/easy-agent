/**
 * TurnContext — the write-through seam between the QueryEngine and the
 * extracted turn pipeline (`dispatch.ts` + `turnPipeline.ts`).
 *
 * `submitMessage` / `submitInternal` used to be private methods reaching into
 * `this.*`. They're now free functions in `dispatch.ts` / `turnPipeline.ts`
 * that receive a `TurnContext`: a read-/write-through view of exactly the
 * engine state the turn lifecycle touches. QueryEngine builds one of these
 * (see `QueryEngine.turnContext()`) and hands it over.
 */

import type { MessageParam } from "@anthropic-ai/sdk/resources/messages.js";
import type { Usage } from "../../types/message.js";
import type {
  PermissionDecision,
  PermissionMode,
  PermissionRequest,
  PermissionRuleSet,
  PermissionSettings,
} from "../../permissions/permissions.js";
import type { ToolContext } from "../../tools/Tool.js";
import type { QueryEngineEvent } from "./types.js";

export interface TurnContext {
  /** Working directory for this session (mirrors toolContext.cwd). */
  readonly cwd: string;
  /** Session id, or undefined when running without persistence. */
  readonly sessionId: string | undefined;

  /** Open a fresh user turn and return its id (see QueryEngine.beginUserTurn). */
  beginUserTurn(): string;
  /** Id of the active user turn (null before the first turn). */
  getCurrentMessageId(): string | null;
  /** Whether the once-per-session SessionStart hook has fired. */
  getSessionStartHooksFired(): boolean;
  setSessionStartHooksFired(fired: boolean): void;
  /** Set or clear the per-turn model override (from a `/command` `model:`). */
  setTurnModelOverride(model: string | null): void;

  /** Live conversation messages. */
  getMessages(): MessageParam[];
  setMessages(messages: MessageParam[]): void;
  /** Cumulative token usage for the session. */
  getTotalUsage(): Usage;
  setTotalUsage(usage: Usage): void;
  /** Usage from the most recent turn (for compaction anchoring). */
  getLastCallUsage(): Usage;
  setLastCallUsage(usage: Usage): void;
  /** Index of the last turn's usage anchor in `messages`. */
  getUsageAnchorIndex(): number;
  setUsageAnchorIndex(index: number): void;
  /** Reset the usage anchor + last-call usage (after a compaction). */
  invalidateUsageAnchor(): void;

  /** Effective model after session/turn overrides. */
  getActiveModel(): string;
  /** Current permission mode (default | plan | auto). */
  getPermissionMode(): PermissionMode;
  setPermissionMode(mode: PermissionMode): void;
  addSessionAllowRules(rules: string[]): void;
  getPermissionSettings(): PermissionSettings | undefined;
  getSessionPermissionRules(): PermissionRuleSet;
  getOnPermissionRequest():
    ((request: PermissionRequest) => Promise<PermissionDecision>) | undefined;
  /** The full tool context, spread into each turn's enriched copy. */
  getToolContext(): ToolContext;

  getNeedsPlanModeExitAttachment(): boolean;
  setNeedsPlanModeExitAttachment(needed: boolean): void;

  setAbortController(controller: AbortController | null): void;

  /** Delegate a slash command (non-skill) to QueryEngine.handleCommand. */
  runCommand(command: string): AsyncGenerator<QueryEngineEvent, { handled: boolean }>;
}
