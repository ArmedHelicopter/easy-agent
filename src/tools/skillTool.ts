/**
 * SkillTool — the "Skill" tool exposed to the model.
 *
 * Loads a SKILL.md from the registry, performs `$ARGUMENTS` /
 * `${CLAUDE_SKILL_DIR}` / `${CLAUDE_SESSION_ID}` substitution, and returns
 * the resulting prompt as the tool result. The model then reads the result
 * (just like any other tool output) and continues the conversation
 * following the skill's instructions.
 *
 * Ephemeral Tool Scoping:
 * The skill's `allowed-tools` whitelist is isolated strictly to the active
 * turn via `ephemeralSkillPermissions` and `context.addTurnScopedAllowRules`
 * rather than permanently mutating global session permission rules.
 *
 * Reference: claude-code-source-code/src/tools/SkillTool/SkillTool.ts
 */

import { z } from "zod";
import {
  findSkill,
  findSkillsByName,
  getSkillsByGroups,
  getAllUserInvocableSkills,
  isGlobalSkill,
} from "../services/skills/registry.js";
import { evaluateSkillPreconditions } from "../services/skills/preconditions.js";
import { ephemeralSkillPermissions } from "../services/skills/ephemeralPermissions.js";
import type { Skill } from "../types/types.js";
import type { Tool, ToolContext, ToolResult } from "./Tool.js";
import { parseToolInput } from "./validation.js";

interface ExtendedToolContext extends ToolContext {
  addTurnScopedAllowRules?: (rules: string[]) => void;
}

export const SkillInputSchema = z.object({
  skill: z
    .string()
    .regex(/^[a-zA-Z0-9_-]+(?::[a-zA-Z0-9_-]+)*$/, "invalid skill name"),
  args: z.string().optional(),
});
export type SkillInput = z.infer<typeof SkillInputSchema>;

/**
 * Apply the three substitution variables documented in DEVELOPMENT-PLAN
 * §17.4. Order matters slightly: we substitute `${CLAUDE_SKILL_DIR}` and
 * `${CLAUDE_SESSION_ID}` BEFORE `$ARGUMENTS` so a literal `$ARGUMENTS`
 * inside an environment variable reference would still work.
 */
function substituteVariables(body: string, skill: Skill, args: string, sessionId: string): string {
  // Posix-style separator on all platforms; matches source `posixifyPath`.
  const dir = skill.baseDir.split(/[\\/]/).join("/");
  return body
    .replaceAll("${CLAUDE_SKILL_DIR}", dir)
    .replaceAll("${CLAUDE_SESSION_ID}", sessionId)
    .replaceAll("$ARGUMENTS", args);
}

function buildPromptText(skill: Skill, args: string, sessionId: string): string {
  const dir = skill.baseDir.split(/[\\/]/).join("/");
  const header = `Base directory for this skill: ${dir}\n\n`;
  return header + substituteVariables(skill.body, skill, args, sessionId);
}

function resolveSkillName(
  name: string,
): { ok: true; skill: Skill } | { ok: false; result: ToolResult } {
  const variants = findSkillsByName(name);
  const distinct = variants.filter((v, i, arr) => {
    const key = v.contentHash ?? v.filePath;
    return arr.findIndex((x) => (x.contentHash ?? x.filePath) === key) === i;
  });
  if (distinct.length > 1) {
    const lines = distinct.map(
      (v) => `- ${v.skillId ?? v.name} (${v.group ?? "global"}): ${v.description}`,
    );
    return {
      ok: false,
      result: {
        content:
          `Error: skill "${name}" is ambiguous. Pass a qualified skillId:\n` + lines.join("\n"),
        isError: true,
      },
    };
  }
  const skill = distinct[0] ?? findSkill(name);
  if (!skill) {
    return {
      ok: false,
      result: {
        content: `Error: skill "${name}" not found. Run with --dump-system-prompt to see the available list.`,
        isError: true,
      },
    };
  }
  return { ok: true, skill };
}

export const skillTool: Tool = {
  name: "Skill",
  description:
    "Execute a named skill within the current conversation. Pass the skill's `name` " +
    "(as listed in the system-reminder block of available skills) and optional `args` " +
    "string. The skill's instructions are returned as text — read them and continue " +
    "the conversation following those instructions. Use a skill instead of improvising " +
    "when one matches the user's request.",
  inputSchema: {
    type: "object",
    properties: {
      skill: {
        type: "string",
        description: "Name of the skill to execute (must match a skill from the registry).",
      },
      args: {
        type: "string",
        description:
          "Optional argument string substituted into the skill's $ARGUMENTS placeholder.",
      },
    },
    required: ["skill"],
    additionalProperties: false,
  },

  async call(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
    const parsed = parseToolInput(SkillInputSchema, input);
    if (!parsed.ok) return parsed.result;
    const { skill: name, args = "" } = parsed.data;

    const resolved = resolveSkillName(name);
    if (!resolved.ok) return resolved.result;
    const skill = resolved.skill;

    if (skill.frontmatter.disableModelInvocation) {
      return {
        content: `Error: skill "${name}" has disable-model-invocation: true and can only be invoked by the user via /${name}.`,
        isError: true,
      };
    }

    if (skill.frontmatter.hasForkContext) {
      return {
        content:
          `Error: skill "${name}" declares context: fork, which requires sub-agent execution. ` +
          "This is not implemented in Easy Agent's stage 17. Remove `context: fork` from " +
          "the SKILL.md frontmatter to run it inline, or wait for the AgentTool stage.",
        isError: true,
      };
    }

    // Comprehensive Precondition and Dependency Checking
    const allSkills = getAllUserInvocableSkills();
    const availableSkills = new Set(allSkills.map((s) => s.skillId ?? s.name));
    const tools = (await import("./index.js")).getAllTools();
    const availableTools = new Set(tools.map((t) => t.name));

    const checkRes = evaluateSkillPreconditions(skill, {
      cwd: context.cwd,
      sessionScientificState: context.sessionScientificState,
      availableSkills,
      availableTools,
    });
    if (!checkRes.isValid) {
      return {
        content:
          `Error: Preconditions failed for skill "${skill.name}":\n` +
          checkRes.unmetReasons.map((r) => `  - ${r}`).join("\n") +
          `\n\nEnsure required files, environment variables, dependencies, and formats are satisfied before invoking.`,
        isError: true,
      };
    }

    // Ephemeral turn-scoped permission scoping (replaces permanent session permission mutation)
    if (skill.frontmatter.allowedTools.length > 0) {
      ephemeralSkillPermissions.pushSkillPermissions(
        skill.name,
        skill.frontmatter.allowedTools,
      );
      const extContext = context as ExtendedToolContext;
      if (extContext.addTurnScopedAllowRules) {
        extContext.addTurnScopedAllowRules(skill.frontmatter.allowedTools);
      }
    }

    const sessionId = context.sessionId ?? "unknown-session";
    const produced = skill.produces_state ?? skill.frontmatter.produces_state ?? [];
    if (context.sessionScientificState && produced.length > 0) {
      for (const tag of produced) {
        context.sessionScientificState.pipelineStates.add(tag);
      }
    }
    const promptText = buildPromptText(skill, args ?? "", sessionId);

    return {
      content:
        `Loaded skill "${skill.name}" (${skill.source}). ` +
        `Follow the instructions below — they ARE your next steps for this turn.\n\n` +
        promptText,
    };
  },

  isReadOnly(): boolean {
    return false;
  },

  isEnabled(): boolean {
    return true;
  },
};

/**
 * Creates a scoped Skill tool that restricts skill execution to the given expert groups.
 * If groups is empty, all skill invocations are rejected.
 */
/** Main-agent Skill: only ungrouped / explicit global skills may be invoked. */
export function createGlobalOnlySkillTool(): Tool {
  return {
    ...skillTool,
    async call(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
      const parsed = parseToolInput(SkillInputSchema, input);
      if (!parsed.ok) return parsed.result;
      const { skill: name } = parsed.data;
      const resolved = resolveSkillName(name);
      if (!resolved.ok) return resolved.result;
      if (!isGlobalSkill(resolved.skill)) {
        return {
          content:
            `Error: skill "${name}" is not a global skill. Delegate to an expert agent ` +
            `or call SkillSearch to find the owning group.`,
          isError: true,
        };
      }
      return skillTool.call(input, context);
    },
  };
}

export interface ScopedSkillToolOptions {
  /** Per-turn working set. When set, replaces the full group as the allowlist. */
  allowlist?: Skill[];
}

function formatAvailableSkills(skills: Skill[], capped: boolean): string {
  if (skills.length === 0) return "(none)";
  const labels = skills.map((s) => s.skillId ?? s.name);
  const shown = labels.slice(0, 20);
  const extra =
    labels.length > 20
      ? ` … and ${labels.length - 20} more`
      : "";
  const capNote = capped ? " (working set capped at 50; pick a narrower expert if missing)" : "";
  return `${shown.join(", ")}${extra}${capNote}`;
}

export function createScopedSkillTool(groups: string[], options: ScopedSkillToolOptions = {}): Tool {
  return {
    ...skillTool,
    async call(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
      const parsed = parseToolInput(SkillInputSchema, input);
      if (!parsed.ok) return parsed.result;
      const { skill: name, args = "" } = parsed.data;

      const groupSkills = getSkillsByGroups(groups);
      const authorizedSkills = options.allowlist ?? groupSkills;
      const capped = options.allowlist !== undefined && groupSkills.length > authorizedSkills.length;
      const authorizedIds = new Set(
        authorizedSkills.flatMap((s) => [s.name, s.skillId, ...(s.aliases ?? [])].filter(Boolean)),
      );

      if (!authorizedIds.has(name) && !authorizedSkills.some((s) => s.name === name)) {
        const available = formatAvailableSkills(authorizedSkills, capped);
        return {
          content:
            `Error: skill "${name}" is not available in this expert agent context.\n` +
            `Available skills: ${available}.`,
          isError: true,
        };
      }

      const resolved = resolveSkillName(name);
      if (!resolved.ok) return resolved.result;
      const skill = resolved.skill;
      if (!authorizedSkills.some((s) => (s.skillId ?? s.name) === (skill.skillId ?? skill.name))) {
        const available = formatAvailableSkills(authorizedSkills, capped);
        return {
          content:
            `Error: skill "${name}" is not available in this expert agent context.\n` +
            `Available skills: ${available}.`,
          isError: true,
        };
      }

      if (skill.frontmatter.disableModelInvocation) {
        return {
          content: `Error: skill "${name}" has disable-model-invocation: true and can only be invoked by the user via /${name}.`,
          isError: true,
        };
      }

      if (skill.frontmatter.hasForkContext) {
        return {
          content:
            `Error: skill "${name}" declares context: fork, which requires sub-agent execution. ` +
            "Remove `context: fork` from the SKILL.md frontmatter to run it inline, or wait for the AgentTool stage.",
          isError: true,
        };
      }

      // Comprehensive Precondition and Dependency Checking
      const checkRes = evaluateSkillPreconditions(skill, {
        cwd: context.cwd,
        sessionScientificState: context.sessionScientificState,
      });
      if (!checkRes.isValid) {
        return {
          content:
            `Error: Preconditions failed for skill "${skill.name}":\n` +
            checkRes.unmetReasons.map((r) => `  - ${r}`).join("\n") +
            `\n\nEnsure required files, environment variables, dependencies, and formats are satisfied before invoking.`,
          isError: true,
        };
      }

      // Ephemeral turn-scoped permission scoping
      if (skill.frontmatter.allowedTools.length > 0) {
        ephemeralSkillPermissions.pushSkillPermissions(
          skill.name,
          skill.frontmatter.allowedTools,
        );
        const extContext = context as ExtendedToolContext;
        if (extContext.addTurnScopedAllowRules) {
          extContext.addTurnScopedAllowRules(skill.frontmatter.allowedTools);
        }
      }

      const sessionId = context.sessionId ?? "unknown-session";
      const produced = skill.produces_state ?? skill.frontmatter.produces_state ?? [];
      if (context.sessionScientificState && produced.length > 0) {
        for (const tag of produced) {
          context.sessionScientificState.pipelineStates.add(tag);
        }
      }
      const promptText = buildPromptText(skill, args ?? "", sessionId);

      return {
        content:
          `Loaded skill "${skill.name}" (${skill.source}). ` +
          `Follow the instructions below — they ARE your next steps for this turn.\n\n` +
          promptText,
      };
    },
  };
}
