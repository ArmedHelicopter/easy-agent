/**
 * `/think` and `/effort` — per-session extended-thinking + reasoning-effort.
 * Extracted verbatim from queryEngine.ts; behavior is unchanged.
 */

import {
  type ThinkingConfig,
  type EffortLevel,
  modelSupportsAdaptiveThinking,
  setSessionThinkingConfig,
  getSessionThinkingConfig,
  setSessionEffortLevel,
  getSessionEffortLevel,
} from "../../../utils/thinking.js";
import type { QueryEngineEvent } from "../types.js";
import type { CommandContext } from "./context.js";

export async function* handleThinkCommand(
  ctx: CommandContext,
  args: string[],
): AsyncGenerator<QueryEngineEvent, { handled: boolean }> {
  // /think on|off|<budget> — per-session extended-thinking override.
  const arg = args[0]?.trim().toLowerCase();
  if (!arg) {
    const cfg = getSessionThinkingConfig();
    const desc = cfg
      ? cfg.type === "enabled"
        ? `enabled (budget ${cfg.budgetTokens})`
        : cfg.type
      : "default (adaptive unless settings/env disable it)";
    yield {
      type: "command",
      kind: "info",
      message: [
        `Extended thinking: ${desc}`,
        "- Usage: /think on        Enable (adaptive, or budgeted on older models)",
        "- Usage: /think off       Disable thinking for this session",
        "- Usage: /think <tokens>  Enable with an explicit token budget",
      ].join("\n"),
    };
    return { handled: true };
  }
  let next: ThinkingConfig;
  if (arg === "off" || arg === "false" || arg === "0") {
    next = { type: "disabled" };
  } else if (arg === "on" || arg === "true" || arg === "adaptive") {
    next = modelSupportsAdaptiveThinking(ctx.getActiveModel())
      ? { type: "adaptive" }
      : { type: "enabled", budgetTokens: 10_000 };
  } else {
    const budget = parseInt(arg, 10);
    if (!Number.isFinite(budget) || budget <= 0) {
      yield {
        type: "command",
        kind: "error",
        message: `Invalid /think argument: ${arg}. Use on, off, or a positive token budget.`,
      };
      return { handled: true };
    }
    next = { type: "enabled", budgetTokens: budget };
  }
  setSessionThinkingConfig(next);
  const label = next.type === "enabled" ? `enabled (budget ${next.budgetTokens})` : next.type;
  yield { type: "command", kind: "info", message: `Extended thinking: ${label}` };
  return { handled: true };
}

export async function* handleEffortCommand(
  args: string[],
): AsyncGenerator<QueryEngineEvent, { handled: boolean }> {
  // /effort low|medium|high|max — set output_config.effort (Anthropic).
  const arg = args[0]?.trim().toLowerCase();
  if (!arg) {
    const current = getSessionEffortLevel();
    yield {
      type: "command",
      kind: "info",
      message: [
        `Reasoning effort: ${current ?? "default (model decides)"}`,
        "- Usage: /effort low|medium|high|max   Set effort for this session",
        "- Usage: /effort default               Clear the override",
        "- Note: only applies to Anthropic models that support effort.",
      ].join("\n"),
    };
    return { handled: true };
  }
  if (arg === "auto" || arg === "default" || arg === "clear" || arg === "off") {
    setSessionEffortLevel(undefined);
    yield {
      type: "command",
      kind: "info",
      message: "Reasoning effort cleared (model default).",
    };
    return { handled: true };
  }
  if (arg !== "low" && arg !== "medium" && arg !== "high" && arg !== "max") {
    yield {
      type: "command",
      kind: "error",
      message: `Invalid effort level: ${arg}. Must be low, medium, high, or max.`,
    };
    return { handled: true };
  }
  setSessionEffortLevel(arg as EffortLevel);
  yield { type: "command", kind: "info", message: `Reasoning effort: ${arg}` };
  return { handled: true };
}
