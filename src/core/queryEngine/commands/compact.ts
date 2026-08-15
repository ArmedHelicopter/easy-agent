/**
 * `/compact [focus]` — manually summarize the conversation.
 * Extracted verbatim from queryEngine.ts; behavior is unchanged.
 */

import { compactMessages } from "../../../context/compaction.js";
import { buildSystemPrompt, renderSystemPrompt } from "../../../context/systemPrompt.js";
import type { QueryEngineEvent } from "../types.js";
import type { CommandContext } from "./context.js";

export async function* handleCompactCommand(
  ctx: CommandContext,
  args: string[],
): AsyncGenerator<QueryEngineEvent, { handled: boolean }> {
  const focus = args.join(" ").trim();
  const manualSystemParts = await buildSystemPrompt({ cwd: ctx.cwd });
  const manualSystemPrompt = renderSystemPrompt(manualSystemParts);
  const result = await compactMessages(ctx.getMessages(), focus || undefined, {
    usage: ctx.getLastCallUsage(),
    usageAnchorIndex: ctx.getUsageAnchorIndex(),
    systemPrompt: manualSystemPrompt,
    model: ctx.getActiveModel(),
    force: true,
  });
  ctx.setMessages(result.messages);
  if (result.didCompact || result.didMicroCompact) {
    ctx.invalidateUsageAnchor();
  }
  yield { type: "messages_updated", messages: [...ctx.getMessages()] };
  if (result.didCompact || result.didMicroCompact) {
    yield {
      type: "compacted",
      summary: result.summary,
      trigger: focus ? "manual" : result.didCompact ? "manual" : "micro",
    };
  } else {
    yield { type: "command", kind: "info", message: "Conversation did not need compaction." };
  }
  return { handled: true };
}
