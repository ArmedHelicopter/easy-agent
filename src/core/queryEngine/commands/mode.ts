/**
 * `/mode [default|plan|auto]` — inspect or switch the permission mode.
 * Extracted verbatim from queryEngine.ts; behavior is unchanged.
 */

import type { PermissionMode } from "../../../permissions/permissions.js";
import type { QueryEngineEvent } from "../types.js";
import type { CommandContext } from "./context.js";

export async function* handleModeCommand(
  ctx: CommandContext,
  args: string[],
): AsyncGenerator<QueryEngineEvent, { handled: boolean }> {
  const nextMode = args[0]?.trim();
  if (!nextMode) {
    yield {
      type: "command",
      kind: "info",
      message:
        `Current mode: ${ctx.getPermissionMode()}` +
        (ctx.getPrePlanMode() ? ` (will restore to ${ctx.getPrePlanMode()} on plan exit)` : ""),
    };
    return { handled: true };
  }
  if (nextMode !== "default" && nextMode !== "plan" && nextMode !== "auto") {
    yield {
      type: "command",
      kind: "error",
      message: `Invalid mode: ${nextMode}. Must be default, plan, or auto.`,
    };
    return { handled: true };
  }
  const previous = ctx.getPermissionMode();
  ctx.setPermissionMode(nextMode as PermissionMode);
  yield { type: "mode_changed", mode: ctx.getPermissionMode(), previousMode: previous };
  yield {
    type: "command",
    kind: "info",
    message: `Mode changed: ${previous} → ${ctx.getPermissionMode()}`,
  };
  return { handled: true };
}
