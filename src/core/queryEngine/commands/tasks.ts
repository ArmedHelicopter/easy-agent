/**
 * `/tasks [task|todo|reset]` — switch the persistent-vs-memory task system.
 * Extracted verbatim from queryEngine.ts; behavior is unchanged.
 */

import { getTaskMode, setTaskMode } from "../../../state/taskModeStore.js";
import { getTaskListId, resetTaskList } from "../../../state/taskStore.js";
import type { QueryEngineEvent } from "../types.js";
import type { CommandContext } from "./context.js";

export async function* handleTasksCommand(
  ctx: CommandContext,
  args: string[],
): AsyncGenerator<QueryEngineEvent, { handled: boolean }> {
  const arg = args[0]?.trim();
  const current = getTaskMode();
  if (!arg) {
    yield {
      type: "command",
      kind: "info",
      message: [
        "Task system status",
        `- Active: ${current} (${current === "task" ? "persistent graph (Task V2)" : "session memory (TodoWrite V1)"})`,
        "- Usage: /tasks task      Use persistent Task V2 tools (default)",
        "- Usage: /tasks todo      Use in-memory TodoWrite V1",
        "- Usage: /tasks reset     Delete every task in the current task list",
      ].join("\n"),
    };
    return { handled: true };
  }
  if (arg === "reset") {
    const taskListId = getTaskListId(ctx.sessionId ?? "default");
    try {
      await resetTaskList(taskListId);
      yield {
        type: "command",
        kind: "info",
        message: `Task list '${taskListId}' has been reset.`,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      yield { type: "command", kind: "error", message: `Failed to reset task list: ${msg}` };
    }
    return { handled: true };
  }
  if (arg !== "task" && arg !== "todo") {
    yield {
      type: "command",
      kind: "error",
      message: `Invalid task mode: ${arg}. Must be task, todo, or reset.`,
    };
    return { handled: true };
  }
  if (arg === current) {
    yield {
      type: "command",
      kind: "info",
      message: `Task system is already '${current}'.`,
    };
    return { handled: true };
  }
  setTaskMode(arg);
  yield { type: "task_mode_changed", mode: arg, previousMode: current };
  yield {
    type: "command",
    kind: "info",
    message: `Task system changed: ${current} → ${arg}.`,
  };
  return { handled: true };
}
