import type { AgentRunResult } from "../../agents/types.js";
import type { WorktreeInfo } from "../../utils/worktree.js";

export function formatResult(args: {
  agentType: string;
  description?: string;
  result: AgentRunResult;
}): string {
  const { agentType, description, result } = args;
  const headerLines = [
    `Sub-agent '${agentType}' completed.`,
    description ? `task: ${description}` : "",
    `turns: ${result.turnCount} | tools used: ${result.totalToolUseCount} | duration: ${result.totalDurationMs}ms`,
    `tokens: ${result.totalTokens} (input ${result.inputTokens}, output ${result.outputTokens})`,
    result.reason !== "completed" ? `stop reason: ${result.reason}` : "",
    result.warnings && result.warnings.length > 0
      ? `warnings:\n${result.warnings.map((w) => `  - ${w}`).join("\n")}`
      : "",
  ].filter(Boolean);

  return [
    headerLines.join("\n"),
    "",
    "<sub_agent_result>",
    result.finalText,
    "</sub_agent_result>",
  ].join("\n");
}

export function formatAsyncLaunchResult(args: {
  agentType: string;
  agentId: string;
  outputFile: string;
  teammateIdentity?: { agentId: string; agentName: string; teamName: string };
  worktreeInfo?: WorktreeInfo;
  isolationWarning?: string;
}): string {
  const {
    agentType,
    agentId,
    outputFile,
    teammateIdentity,
    worktreeInfo,
    isolationWarning,
  } = args;

  const summary = [
    teammateIdentity
      ? `Teammate '${teammateIdentity.agentName}' joined team '${teammateIdentity.teamName}' (agent_type: ${agentType}).`
      : `Async sub-agent '${agentType}' launched successfully.`,
    `agent_id: ${agentId} (internal — do not mention to the user)`,
    `output_file: ${outputFile}`,
    teammateIdentity
      ? `You can SendMessage to this teammate any time using { to: "${teammateIdentity.agentName}" }.`
      : "",
    worktreeInfo
      ? `worktree: ${worktreeInfo.worktreePath} (branch: ${worktreeInfo.worktreeBranch})`
      : "",
    isolationWarning ? `warning: ${isolationWarning}` : "",
    "",
    "The agent is working in the background. You will be notified automatically via a `<task-notification>` user message when it completes.",
    "do NOT sleep, poll, or proactively check on its progress.",
    "Do not duplicate this agent's work — avoid working with the same files or topics it is using.",
    "Work on non-overlapping tasks (which may include launching MORE background agents in parallel for genuinely independent subtasks), or briefly tell the user what you launched and end your response. Either is fine; pick whichever fits the conversation.",
    "If the user explicitly asks for progress before completion, you may Read the output_file once or run `tail` on it.",
    "Do NOT spawn a duplicate sub-agent for the same task while this one is running.",
  ]
    .filter(Boolean)
    .join("\n");

  return [
    summary,
    "",
    "<async_launched>",
    `  <agent_id>${agentId}</agent_id>`,
    `  <agent_type>${agentType}</agent_type>`,
    `  <output_file>${outputFile}</output_file>`,
    worktreeInfo ? `  <worktree_path>${worktreeInfo.worktreePath}</worktree_path>` : "",
    worktreeInfo ? `  <worktree_branch>${worktreeInfo.worktreeBranch}</worktree_branch>` : "",
    "</async_launched>",
  ]
    .filter(Boolean)
    .join("\n");
}
