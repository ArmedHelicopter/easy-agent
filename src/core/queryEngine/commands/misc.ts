/**
 * `/help`, `/clear`, `/history` — the remaining inline commands, extracted so
 * `QueryEngine.handleCommand` is a pure dispatch table. Behavior is unchanged.
 */

import { formatProjectSessionHistory } from "../../../session/history.js";
import type { QueryEngineEvent } from "../types.js";
import type { CommandContext } from "./context.js";

export function* handleHelpCommand(): Generator<QueryEngineEvent, { handled: boolean }> {
  yield {
    type: "command",
    kind: "info",
    message:
      "Commands: /help /clear /config [list|get|set] /cost /model [name|list|default] /mode [default|plan|auto] /think [on|off|<budget>] /effort [low|medium|high|max] /tasks [task|todo|reset] /mcp [tools <name>|reconnect <name>] /plugin [install|enable|disable|marketplace|reload ...] /reload-plugins /skills [reload] /agents /hooks /output-style [name] /history /compact /rewind [n] /status /context /doctor /copy [n] /export [file] /resume [n|id] /diff [n] /init /permissions [allow|deny|remove <rule>] /memory [edit <n>] /<skill-or-command> [args] /exit /quit /bye",
  };
  return { handled: true };
}

export function* handleClearCommand(
  ctx: CommandContext,
): Generator<QueryEngineEvent, { handled: boolean }> {
  ctx.setMessages([]);
  ctx.invalidateUsageAnchor();
  yield { type: "session_cleared" };
  yield { type: "messages_updated", messages: [] };
  yield { type: "command", kind: "info", message: "Conversation cleared." };
  return { handled: true };
}

export async function* handleHistoryCommand(
  ctx: CommandContext,
): AsyncGenerator<QueryEngineEvent, { handled: boolean }> {
  yield {
    type: "command",
    kind: "info",
    message: await formatProjectSessionHistory(ctx.cwd),
  };
  return { handled: true };
}
