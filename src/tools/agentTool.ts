/**
 * Agent tool — the model's "delegate to a sub-agent" handle.
 *
 * Facade module delegating to domain services under src/tools/agent/*.
 */

import type { Tool, ToolContext, ToolResult } from "./Tool.js";
import {
  AgentInputSchema,
  type AgentInput,
  executeAgentTool,
} from "./agent/index.js";

export { AgentInputSchema, type AgentInput };

export const agentTool: Tool = {
  name: "Agent",
  description:
    "Delegate a focused subtask to a specialized sub-agent. The sub-agent runs in its own context window with its own tool set, completes the task, and returns a concise summary. " +
    "Use this when the subtask requires multiple tool calls (search, read many files, etc.) and you want to keep the main conversation context clean. " +
    "Choose `subagent_type` based on the available sub-agent definitions listed in the system prompt's <system-reminder> block. Defaults to 'general-purpose' if omitted. " +
    "The sub-agent does NOT see the main conversation history — write a self-contained `prompt`.",
  inputSchema: {
    type: "object",
    properties: {
      prompt: {
        type: "string",
        description:
          "Self-contained task description for the sub-agent. The sub-agent has no access to the main conversation, so include all the context it needs.",
      },
      description: {
        type: "string",
        description: "A short (3-5 word) name for the task, shown in the UI.",
      },
      subagent_type: {
        type: "string",
        description:
          "Which sub-agent definition to use (e.g. 'general-purpose', 'Explore', or a custom name from .easy-agent/agents/). Defaults to 'general-purpose'.",
      },
      model: {
        type: "string",
        description:
          "Optional model override for this sub-agent. If omitted, the agent definition's `model` is used; if that is also omitted, the parent's model is used.",
      },
      run_in_background: {
        type: "boolean",
        description:
          "If true, the sub-agent runs in the background. The tool call returns immediately with `{ status: 'async_launched', agent_id, output_file }`. " +
          "You will be automatically notified via a `<task-notification>` user message when the sub-agent finishes — do NOT sleep, poll, or proactively check on its progress. " +
          "Use foreground (default) when you need the agent's results before you can proceed; use background only when you have independent work to do in parallel.",
      },
      isolation: {
        type: "string",
        enum: ["none", "worktree"],
        description:
          "Filesystem isolation level. 'worktree' runs the sub-agent inside a fresh `git worktree` so its file edits don't touch the main working copy until you review them. " +
          "When omitted, falls back to the agent definition's `isolation` field, then to 'none'. " +
          "Setting this explicitly OVERRIDES the agent definition — pass 'none' only when you have a strong reason to bypass an agent that was defined with worktree isolation. " +
          "Worktree isolation requires the working directory to be inside a git repository; otherwise the sub-agent runs without isolation and a warning is returned alongside the result.",
      },
      name: {
        type: "string",
        description:
          'Agent Teams only — register this sub-agent as a named teammate under the active team. The name becomes the address other members use in `SendMessage({ to: "<name>", ... })`. ' +
          'Must be a short alphanumeric handle (e.g. "backend", "reviewer"). Requires `team_name` to also be set and forces `run_in_background: true` (a named teammate that runs in the foreground would never be reachable by a message). ' +
          "Available only when the Agent Teams feature flag is on; omit otherwise.",
      },
      team_name: {
        type: "string",
        description:
          "Agent Teams only — the team to which this named teammate belongs. Must match the currently active team (the one returned by your previous `TeamCreate` call). " +
          "Required when `name` is set; ignored otherwise.",
      },
    },
    required: ["prompt", "description"],
    additionalProperties: false,
  },

  async call(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
    return executeAgentTool(input, context);
  },

  isReadOnly(): boolean {
    return true;
  },

  isEnabled(): boolean {
    return true;
  },

  isConcurrencySafe(): boolean {
    return true;
  },
};
