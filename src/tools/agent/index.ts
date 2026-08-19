import { findAgent, getAllAgents } from "../../agents/registry.js";
import type { AgentIsolation } from "../../agents/types.js";
import type { Tool, ToolContext, ToolResult } from "../Tool.js";
import { parseToolInput } from "../validation.js";
import { DEFAULT_MODEL } from "../../services/api/client.js";
import type {
  PermissionDecision,
  PermissionMode,
  PermissionRequest,
  PermissionRuleSet,
  PermissionSettings,
} from "../../permissions/permissions.js";
import { AgentInputSchema } from "./schema.js";
import { validateTeamInvariants } from "./teamValidation.js";
import { setupWorktreeIsolation } from "./worktreeIsolation.js";
import { launchAsyncAgent } from "./asyncLauncher.js";
import { runSynchronousAgent } from "./syncRunner.js";
import {
  appendReviewFooter,
  recordAgentCompletion,
} from "../../services/scientific/reviewProtocol.js";

export * from "./schema.js";
export * from "./formatter.js";
export * from "./teamValidation.js";
export * from "./worktreeIsolation.js";
export * from "./asyncLauncher.js";
export * from "./syncRunner.js";

async function loadAllTools(): Promise<Tool[]> {
  const { getAllTools } = await import("../index.js");
  return getAllTools();
}

export async function executeAgentTool(
  input: Record<string, unknown>,
  context: ToolContext,
): Promise<ToolResult> {
  const parsed = parseToolInput(AgentInputSchema, input);
  if (!parsed.ok) return parsed.result;

  const {
    prompt,
    description,
    subagent_type,
    model,
    run_in_background,
    isolation,
    name,
    team_name,
  } = parsed.data;

  const agentType = subagent_type || "general-purpose";
  const def = findAgent(agentType);
  if (!def) {
    const available = getAllAgents()
      .map((a) => a.agentType)
      .join(", ");
    return {
      content: `Error: sub-agent type '${agentType}' is not registered. Available types: ${available || "(none)"}.`,
      isError: true,
    };
  }

  const teamValidation = validateTeamInvariants({
    name,
    team_name,
    context,
    run_in_background,
  });
  if (teamValidation.error) {
    return {
      content: teamValidation.error,
      isError: true,
    };
  }
  const teammateIdentity = teamValidation.teammateIdentity;

  let allTools = await loadAllTools();
  if (def.skillGroups !== undefined) {
    const { createScopedSkillTool } = await import("../skillTool.js");
    const { createSkillSearchTool } = await import("../skillSearchTool.js");
    const { selectSubagentSkillSet } = await import("../../services/skills/subagentCap.js");
    const { accessSet } = selectSubagentSkillSet({
      groups: def.skillGroups,
      prompt,
      sessionState: context.sessionScientificState,
    });
    const scopedSkill = createScopedSkillTool(def.skillGroups, { allowlist: accessSet });
    const scopedSearch = createSkillSearchTool(def.skillGroups, { pool: accessSet });
    allTools = allTools.map((t) => {
      if (t.name === "Skill") return scopedSkill;
      if (t.name === "SkillSearch") return scopedSearch;
      return t;
    });
  } else {
    // Unscoped built-ins (general-purpose / Explore) must not inherit the
    // global scientific library via Skill / SkillSearch.
    allTools = allTools.filter((t) => t.name !== "Skill" && t.name !== "SkillSearch");
  }

  const resolvedModel = model || def.model || context.defaultModel || DEFAULT_MODEL;

  const permissionMode = context.getPermissionMode?.() as PermissionMode | undefined;
  const permissionSettings = context.permissionSettings as PermissionSettings | undefined;
  const sessionPermissionRules = context.sessionPermissionRules as PermissionRuleSet | undefined;
  const onPermissionRequest = context.onPermissionRequest as
    ((request: PermissionRequest) => Promise<PermissionDecision>) | undefined;

  const effectiveIsolation: AgentIsolation = isolation ?? def.isolation ?? "none";
  const { worktreeInfo, isolationWarning } = await setupWorktreeIsolation(
    agentType,
    context.cwd,
    effectiveIsolation,
  );

  const isNamedTeammate = teammateIdentity !== undefined;
  if (run_in_background === true || isNamedTeammate) {
    return launchAsyncAgent({
      agentType,
      agentDefinition: def,
      prompt,
      description,
      model,
      resolvedModel,
      availableTools: allTools,
      context,
      teammateIdentity,
      worktreeInfo,
      isolationWarning,
      permissionMode,
      permissionSettings,
      sessionPermissionRules,
      onPermissionRequest,
    });
  }

  const result = await runSynchronousAgent({
    agentType,
    agentDefinition: def,
    prompt,
    description,
    resolvedModel,
    availableTools: allTools,
    context,
    teammateIdentity,
    worktreeInfo,
    isolationWarning,
    permissionMode,
    permissionSettings,
    sessionPermissionRules,
    onPermissionRequest,
  });
  return applyScientificReviewToToolResult(context.sessionId ?? "default", def, result);
}

function applyScientificReviewToToolResult(
  sessionId: string,
  def: { agentType: string; skillGroups?: string[] },
  result: ToolResult,
): ToolResult {
  const { footer } = recordAgentCompletion({
    sessionId,
    agentType: def.agentType,
    skillGroups: def.skillGroups,
    succeeded: result.isError !== true,
  });
  if (!footer || typeof result.content !== "string") return result;
  return { ...result, content: appendReviewFooter(result.content, footer) };
}
