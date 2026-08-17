/**
 * Skill registry — central in-memory state for loaded skills.
 *
 * Two maps mirror the source code's split between always-on skills and
 * conditionally-activated ones (paths frontmatter):
 *
 *   - `dynamic`     : visible to the model right now. Initial set comes from
 *                     loadAllSkills(); conditional skills are promoted in
 *                     when their paths match touched files.
 *   - `conditional` : declared with `paths` but not yet activated.
 *
 * Two sources of skills (user / project) are merged at load time with
 * project overriding user when names collide. After load the source
 * doesn't matter for execution — it only affects the discovery listing.
 *
 * Reference: claude-code-source-code/src/skills/loadSkillsDir.ts
 * (`getSkillDirCommands` + `activateConditionalSkillsForPaths`).
 */

import type { Skill } from "../../types/types.js";
import { SkillDag } from "./dag.js";
import {
  evaluateSkillPreconditions,
  type SkillEvaluationContext,
} from "./preconditions.js";
import { auditChannel } from "./auditChannel.js";
import type { SessionScientificState } from "./types/scientificTypes.js";

import { logWarn } from "../../utils/log.js";

const dynamic = new Map<string, Skill>();
const conditional = new Map<string, Skill>();
let skillDag: SkillDag | undefined;
let initialized = false;

/**
 * Replace the registry with a freshly-loaded set. Called once at startup
 * by bootstrapSkills(). The split between dynamic / conditional happens
 * here based on whether `frontmatter.paths` is present.
 * Validates dependencies and cycle detection via SkillDag.
 */
function skillKey(skill: Skill): string {
  return skill.skillId ?? skill.name;
}

export function setSkills(skills: Skill[]): void {
  dynamic.clear();
  conditional.clear();
  for (const skill of skills) {
    const key = skillKey(skill);
    if (skill.frontmatter.paths && skill.frontmatter.paths.length > 0) {
      conditional.set(key, skill);
    } else {
      dynamic.set(key, skill);
    }
  }

  // Build and validate SkillDag for cycle detection
  try {
    skillDag = SkillDag.build(skills);
  } catch (err) {
    logWarn(`[SkillRegistry] Failed to build SkillDag: ${(err as Error).message}`);
    skillDag = undefined;
  }
  initialized = true;
}

/** Has bootstrapSkills() ever been called? Useful for warning suppression. */
export function isSkillsInitialized(): boolean {
  return initialized;
}

/** Get the active SkillDag instance if initialized. */
export function getSkillDag(): SkillDag | undefined {
  return skillDag;
}

/**
 * Skills currently visible to the model — used to build the discovery
 * listing in the system prompt. EXCLUDES `disable-model-invocation` skills
 * and skills with unmet activation preconditions (files, env, os, tools, binaries, DAG dependencies).
 */
export function getModelVisibleSkills(context?: SkillEvaluationContext): Skill[] {
  const evalContext: SkillEvaluationContext = {
    cwd: context?.cwd ?? process.cwd(),
    availableSkills:
      context?.availableSkills ?? new Set([...dynamic.keys(), ...conditional.keys()]),
    ...context,
  };

  return [...dynamic.values()]
    .filter((s) => !s.frontmatter.disableModelInvocation)
    .filter((s) => {
      const result = evaluateSkillPreconditions(s, evalContext);
      return result.isValid;
    });
}

/** Check whether a skill is a global skill (visible to the main agent). */
export function isGlobalSkill(skill: Skill): boolean {
  const groups = skill.groups ?? (skill.group ? [skill.group] : []);
  if (groups.length === 0) return true;
  return groups.some((g) => {
    const lower = g.trim().toLowerCase();
    return lower === "global" || lower === "*";
  });
}

/** Check whether a skill belongs to any of the specified expert groups. */
export function matchesSkillGroups(skill: Skill, groups: string[]): boolean {
  if (groups.length === 0) return false;
  const groupSet = new Set(groups.map((g) => g.trim().toLowerCase()));
  const skillGroups = skill.groups ?? (skill.group ? [skill.group] : []);
  return skillGroups.some((g) => groupSet.has(g.trim().toLowerCase()));
}

/**
 * Returns model-visible skills that belong to ANY of the specified expert groups.
 * Excludes disableModelInvocation skills and skills with unmet preconditions.
 */
export function getSkillsByGroups(
  groups: string[],
  context?: SkillEvaluationContext,
): Skill[] {
  if (groups.length === 0) return [];
  return getModelVisibleSkills(context).filter((s) => matchesSkillGroups(s, groups));
}

/**
 * Returns only global skills (ungrouped or explicit 'global'/'*'),
 * which are the only skills visible to the main agent's system prompt.
 */
export function getGlobalSkills(context?: SkillEvaluationContext): Skill[] {
  return getModelVisibleSkills(context).filter(isGlobalSkill);
}

export interface GatedSkillsResult {
  skills: Skill[];
  unverifiedCount: number;
  gatedCount: number;
}

/**
 * Returns model-visible skills for the specified expert groups filtered by
 * deterministic precondition type checking against current session state.
 */
export function getGatedSkills(
  groups: string[],
  sessionState?: SessionScientificState,
  context?: SkillEvaluationContext,
): GatedSkillsResult {
  const evalContext: SkillEvaluationContext = {
    cwd: context?.cwd ?? process.cwd(),
    availableSkills:
      context?.availableSkills ?? new Set([...dynamic.keys(), ...conditional.keys()]),
    ...context,
    sessionScientificState: sessionState,
  };

  const candidateSkills = [...dynamic.values()]
    .filter((s) => !s.frontmatter.disableModelInvocation)
    .filter((s) => (groups.length > 0 ? matchesSkillGroups(s, groups) : isGlobalSkill(s)));

  if (!sessionState) {
    const validSkills = candidateSkills.filter(
      (s) => evaluateSkillPreconditions(s, evalContext).isValid,
    );
    return {
      skills: validSkills,
      unverifiedCount: validSkills.filter((s) => s.preconditionStatus === "unverified").length,
      gatedCount: candidateSkills.length - validSkills.length,
    };
  }

  const validSkills: Skill[] = [];
  let unverifiedCount = 0;
  let gatedCount = 0;

  for (const skill of candidateSkills) {
    const res = evaluateSkillPreconditions(skill, evalContext);
    if (res.isValid) {
      validSkills.push(skill);
      if (res.status === "unverified") {
        unverifiedCount++;
      }
    } else {
      gatedCount++;
      auditChannel.recordRejection(
        {
          toolName: skill.name,
          isValid: false,
          status: "gated",
          rejectionReasons: res.unmetReasons,
          softWarnings: res.softWarnings,
        },
        sessionState,
        skill.pluginId,
      );
    }
  }

  return {
    skills: validSkills,
    unverifiedCount,
    gatedCount,
  };
}

/**
 * All skills that the user could invoke via `/<name>`, INCLUDING
 * disable-model-invocation ones (the flag only hides from the AI listing,
 * the user can still trigger them) and conditional ones (so users aren't
 * surprised by "command not found" before the file path matches).
 */
export function getAllUserInvocableSkills(): Skill[] {
  return [...dynamic.values(), ...conditional.values()];
}

function allRegisteredSkills(): Skill[] {
  return [...dynamic.values(), ...conditional.values()];
}

function matchesLookup(skill: Skill, name: string): boolean {
  if (skill.name === name) return true;
  if (skill.skillId === name) return true;
  return Boolean(skill.aliases?.includes(name));
}

/** All registered skills whose short name, skillId, or alias matches. */
export function findSkillsByName(name: string): Skill[] {
  return allRegisteredSkills().filter((s) => matchesLookup(s, name));
}

/**
 * Look up by short name, skillId, or alias. If several variants share the
 * short name, the first registered match is returned; callers that need to
 * disambiguate should use `findSkillsByName`.
 */
export function findSkill(name: string): Skill | undefined {
  const exact = dynamic.get(name) ?? conditional.get(name);
  if (exact) return exact;
  const matches = findSkillsByName(name);
  return matches[0];
}

/**
 * Promote a conditional skill into the dynamic map. Returns true when the
 * skill was previously latent — caller may want to surface that fact in the
 * UI ("activated skill X").
 */
export function activateConditional(name: string): boolean {
  const skill = findSkillsByName(name).find((s) =>
    [...conditional.values()].some((c) => (c.skillId ?? c.name) === (s.skillId ?? s.name)),
  );
  if (!skill) return false;
  const key = skill.skillId ?? skill.name;
  if (!conditional.has(key)) return false;
  conditional.delete(key);
  dynamic.set(key, skill);
  return true;
}

/** Iterate over the conditional skills (read-only view). */
export function listConditionalSkills(): Skill[] {
  return [...conditional.values()];
}

/** Drop everything — only used by tests / hot reload. */
export function clearSkills(): void {
  dynamic.clear();
  conditional.clear();
  skillDag = undefined;
  initialized = false;
}
