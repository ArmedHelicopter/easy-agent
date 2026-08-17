import type { AgentIsolation } from "../../agents/types.js";
import {
  createAgentWorktree,
  hasWorktreeChanges,
  isInsideGitRepo,
  removeAgentWorktree,
  type WorktreeInfo,
} from "../../utils/worktree.js";

export interface WorktreeSetupResult {
  worktreeInfo?: WorktreeInfo;
  isolationWarning?: string;
}

export async function setupWorktreeIsolation(
  agentType: string,
  cwd: string,
  requestedIsolation: AgentIsolation,
): Promise<WorktreeSetupResult> {
  if (requestedIsolation !== "worktree") {
    return {};
  }

  const inRepo = await isInsideGitRepo(cwd);
  if (!inRepo) {
    return {
      isolationWarning:
        "Worktree isolation requested but the working directory is not inside a git repository. Falling back to no isolation.",
    };
  }

  try {
    const slug = `agent-${agentType.toLowerCase().replaceAll(/[^a-z0-9-]/g, "-")}-${Date.now().toString(36)}`;
    const worktreeInfo = await createAgentWorktree(slug, cwd);
    return { worktreeInfo };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return {
      isolationWarning: `Failed to create worktree (${msg}). Falling back to no isolation.`,
    };
  }
}

export async function cleanupWorktreeAfterRun(
  worktreeInfo: WorktreeInfo,
): Promise<{ worktreePath?: string; worktreeBranch?: string }> {
  let dirty = true;
  try {
    dirty = await hasWorktreeChanges(worktreeInfo.worktreePath, worktreeInfo.headCommit);
  } catch {
    dirty = true;
  }

  if (dirty) {
    return {
      worktreePath: worktreeInfo.worktreePath,
      worktreeBranch: worktreeInfo.worktreeBranch,
    };
  }

  await removeAgentWorktree(worktreeInfo);
  return {};
}

export async function cleanupWorktreeOnFailure(worktreeInfo: WorktreeInfo): Promise<void> {
  let dirty = true;
  try {
    dirty = await hasWorktreeChanges(worktreeInfo.worktreePath, worktreeInfo.headCommit);
  } catch {
    dirty = true;
  }

  if (!dirty) {
    await removeAgentWorktree(worktreeInfo);
  }
}
