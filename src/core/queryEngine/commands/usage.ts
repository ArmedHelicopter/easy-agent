/**
 * `/cost` — report cumulative session token usage.
 * Extracted verbatim from queryEngine.ts; behavior is unchanged.
 */

import type { QueryEngineEvent } from "../types.js";
import type { CommandContext } from "./context.js";

export async function* handleUsageCommand(
  ctx: CommandContext,
): AsyncGenerator<QueryEngineEvent, { handled: boolean }> {
  const usage = ctx.getTotalUsage();
  yield {
    type: "command",
    kind: "info",
    message: `Session usage\n- Input tokens: ${usage.input_tokens}\n- Output tokens: ${usage.output_tokens}\n- Total tokens: ${usage.input_tokens + usage.output_tokens}`,
  };
  return { handled: true };
}
