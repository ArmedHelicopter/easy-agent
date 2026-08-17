import type { AgentDefinition } from "../../agents/types.js";
import type { Tool, ToolContext, ToolResult } from "../Tool.js";
import type {
  PermissionDecision,
  PermissionMode,
  PermissionRequest,
  PermissionRuleSet,
  PermissionSettings,
} from "../../permissions/permissions.js";
import {
  completeSubAgentProgress,
  startSubAgentProgress,
  updateSubAgentProgress,
} from "../../state/subAgentProgressStore.js";
import type { WorktreeInfo } from "../../utils/worktree.js";
import { formatResult } from "./formatter.js";
import { cleanupWorktreeAfterRun, cleanupWorktreeOnFailure } from "./worktreeIsolation.js";
import type { TeammateIdentity } from "./teamValidation.js";

async function loadRunChildAgent(): Promise<
  (typeof import("../../agents/runAgent.js"))["runChildAgent"]
> {
  const mod = await import("../../agents/runAgent.js");
  return mod.runChildAgent;
}

export interface RunSynchronousAgentOptions {
  agentType: string;
  agentDefinition: AgentDefinition;
  prompt: string;
  description?: string;
  resolvedModel: string;
  availableTools: Tool[];
  context: ToolContext;
  teammateIdentity?: TeammateIdentity;
  worktreeInfo?: WorktreeInfo;
  isolationWarning?: string;
  permissionMode?: PermissionMode;
  permissionSettings?: PermissionSettings;
  sessionPermissionRules?: PermissionRuleSet;
  onPermissionRequest?: (request: PermissionRequest) => Promise<PermissionDecision>;
}

export async function runSynchronousAgent(
  options: RunSynchronousAgentOptions,
): Promise<ToolResult> {
  const {
    agentType,
    agentDefinition,
    prompt,
    description,
    resolvedModel,
    availableTools,
    context,
    teammateIdentity,
    worktreeInfo,
    isolationWarning,
    permissionMode,
    permissionSettings,
    sessionPermissionRules,
    onPermissionRequest,
  } = options;

  const progressKey = context.toolUseId;
  if (progressKey) {
    startSubAgentProgress(progressKey, {
      agentType,
      ...(teammateIdentity ? { teammateName: teammateIdentity.agentName } : {}),
      ...(description ? { description } : {}),
    });
  }

  const onProgress = progressKey
    ? (event: import("../../agents/runAgent.js").AgentProgressEvent): void => {
        switch (event.type) {
          case "tool_use_start":
            updateSubAgentProgress(progressKey, {
              lastToolName: event.toolName,
              lastToolIsError: false,
            });
            break;
          case "tool_use_done":
            updateSubAgentProgress(progressKey, {
              lastToolName: event.toolName,
              lastToolIsError: event.isError === true,
            });
            break;
          case "turn_usage": {
            const u = event.cumulativeUsage;
            const totalTokens =
              u.input_tokens +
              u.output_tokens +
              (u.cache_creation_input_tokens ?? 0) +
              (u.cache_read_input_tokens ?? 0);
            updateSubAgentProgress(progressKey, {
              inputTokens: u.input_tokens,
              outputTokens: u.output_tokens,
              totalTokens,
            });
            break;
          }
          default:
            break;
        }
      }
    : undefined;

  try {
    const runChildAgent = await loadRunChildAgent();
    const result = await runChildAgent({
      agentDefinition,
      prompt,
      availableTools,
      model: resolvedModel,
      parentToolContext: context,
      ...(permissionMode ? { permissionMode } : {}),
      ...(permissionSettings ? { permissionSettings } : {}),
      ...(sessionPermissionRules ? { sessionPermissionRules } : {}),
      ...(onPermissionRequest ? { onPermissionRequest } : {}),
      ...(context.abortSignal ? { abortSignal: context.abortSignal } : {}),
      ...(onProgress ? { onProgress } : {}),
      ...(worktreeInfo ? { cwdOverride: worktreeInfo.worktreePath } : {}),
    });

    let worktreeFinal: { worktreePath?: string; worktreeBranch?: string } = {};
    if (worktreeInfo) {
      worktreeFinal = await cleanupWorktreeAfterRun(worktreeInfo);
    }

    if (progressKey) {
      completeSubAgentProgress(progressKey, {
        reason: result.reason,
        durationMs: result.totalDurationMs,
        totalTokens: result.totalTokens,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        toolUseCount: result.totalToolUseCount,
      });
    }

    const formatted = formatResult({ agentType, description, result });
    const extras: string[] = [];
    if (isolationWarning) extras.push(`warning: ${isolationWarning}`);
    if (worktreeFinal.worktreePath) {
      extras.push(
        `worktree: ${worktreeFinal.worktreePath} (branch: ${worktreeFinal.worktreeBranch}) — uncommitted changes preserved.`,
      );
    }
    return {
      content: extras.length > 0 ? `${formatted}\n\n${extras.join("\n")}` : formatted,
    };
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);

    if (worktreeInfo) {
      await cleanupWorktreeOnFailure(worktreeInfo);
    }

    if (progressKey) {
      completeSubAgentProgress(progressKey, {
        reason: "model_error",
        durationMs: 0,
        totalTokens: 0,
        inputTokens: 0,
        outputTokens: 0,
        toolUseCount: 0,
        isError: true,
      });
    }
    return {
      content: `Error: sub-agent '${agentType}' failed to complete: ${msg}`,
      isError: true,
    };
  }
}
