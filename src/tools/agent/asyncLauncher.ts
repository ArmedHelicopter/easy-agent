import type { AgentDefinition } from "../../agents/types.js";
import type { Tool, ToolContext, ToolResult } from "../Tool.js";
import type {
  PermissionDecision,
  PermissionMode,
  PermissionRequest,
  PermissionRuleSet,
  PermissionSettings,
} from "../../permissions/permissions.js";
import { registerAsyncAgent } from "../../state/asyncAgentStore.js";
import { ensureTaskOutputFile } from "../../utils/taskOutput.js";
import { addTeamMember, type TeamMember } from "../../utils/teamHelpers.js";
import type { WorktreeInfo } from "../../utils/worktree.js";
import { formatAsyncLaunchResult } from "./formatter.js";
import type { TeammateIdentity } from "./teamValidation.js";

function generateAgentId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export const DEFAULT_MAX_CONCURRENT_ASYNC_AGENTS = 8;

/**
 * Bounded semaphore so fire-and-forget sub-agents cannot spawn unbounded
 * LLM loops / worktrees (DEF-31).
 */
export class AsyncAgentSemaphore {
  private inFlight = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private maxConcurrent: number = DEFAULT_MAX_CONCURRENT_ASYNC_AGENTS) {
    this.maxConcurrent = Math.max(1, maxConcurrent);
  }

  getMax(): number {
    return this.maxConcurrent;
  }

  setMax(max: number): void {
    this.maxConcurrent = Math.max(1, max);
  }

  getInFlight(): number {
    return this.inFlight;
  }

  getWaiting(): number {
    return this.waiters.length;
  }

  async acquire(): Promise<void> {
    if (this.inFlight < this.maxConcurrent) {
      this.inFlight += 1;
      return;
    }
    await new Promise<void>((resolve) => {
      this.waiters.push(resolve);
    });
  }

  release(): void {
    const next = this.waiters.shift();
    if (next) {
      next();
      return;
    }
    this.inFlight = Math.max(0, this.inFlight - 1);
  }

  reset(): void {
    this.inFlight = 0;
    this.waiters.length = 0;
  }
}

export const asyncAgentSemaphore = new AsyncAgentSemaphore();

async function loadRunAsyncAgentLifecycle(): Promise<
  (typeof import("../../agents/runAsyncAgent.js"))["runAsyncAgentLifecycle"]
> {
  const mod = await import("../../agents/runAsyncAgent.js");
  return mod.runAsyncAgentLifecycle;
}

export interface LaunchAsyncAgentOptions {
  agentType: string;
  agentDefinition: AgentDefinition;
  prompt: string;
  description?: string;
  model?: string;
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

export async function launchAsyncAgent(
  options: LaunchAsyncAgentOptions,
): Promise<ToolResult> {
  const {
    agentType,
    agentDefinition,
    prompt,
    description,
    model,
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

  const agentId = teammateIdentity ? teammateIdentity.agentId : generateAgentId();
  const sessionIdForOutput = context.sessionId ?? "default";
  const outputFile = await ensureTaskOutputFile(sessionIdForOutput, agentId);

  if (teammateIdentity) {
    const member: TeamMember = {
      agentId: teammateIdentity.agentId,
      name: teammateIdentity.agentName,
      agentType,
      ...(model ? { model } : {}),
      joinedAt: Date.now(),
      isActive: true,
      outputFile,
      ...(worktreeInfo
        ? {
            worktreePath: worktreeInfo.worktreePath,
            worktreeBranch: worktreeInfo.worktreeBranch,
            gitRoot: worktreeInfo.gitRoot,
          }
        : {}),
    };
    await addTeamMember(teammateIdentity.teamName, member);
  }

  const entry = registerAsyncAgent({
    agentId,
    agentType,
    ...(teammateIdentity ? { teammateName: teammateIdentity.agentName } : {}),
    ...(description ? { description } : {}),
    prompt,
    outputFile,
    isolated: !!worktreeInfo,
    ...(worktreeInfo ? { worktreePath: worktreeInfo.worktreePath } : {}),
    ...(worktreeInfo ? { worktreeBranch: worktreeInfo.worktreeBranch } : {}),
  });

  const runAsyncLifecycle = await loadRunAsyncAgentLifecycle();
  void (async () => {
    await asyncAgentSemaphore.acquire();
    try {
      await runAsyncLifecycle({
        entry,
        agentDefinition,
        prompt,
        ...(description ? { description } : {}),
        availableTools,
        model: resolvedModel,
        parentToolContext: context,
        ...(permissionMode ? { permissionMode } : {}),
        ...(permissionSettings ? { permissionSettings } : {}),
        ...(sessionPermissionRules ? { sessionPermissionRules } : {}),
        ...(onPermissionRequest ? { onPermissionRequest } : {}),
        ...(worktreeInfo ? { worktreeInfo } : {}),
        ...(teammateIdentity ? { teammateIdentity } : {}),
      });
    } catch {
      // Lifecycle records failure itself; never reject the fire-and-forget path.
    } finally {
      asyncAgentSemaphore.release();
    }
  })();

  const content = formatAsyncLaunchResult({
    agentType,
    agentId,
    outputFile,
    teammateIdentity,
    worktreeInfo,
    isolationWarning,
  });

  return { content };
}
