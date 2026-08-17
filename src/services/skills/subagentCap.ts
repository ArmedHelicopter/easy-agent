/**
 * Sub-agent skill capacity. Li et al. arXiv:2601.04748 §5.2:
 *   |S| ≤ 20  → selection accuracy > 95%  (listing / what the model sees)
 *   |S| > 50  → accuracy drops sharply      (hard access ceiling)
 *
 * Claude Code puts every skill's name+description in the discovery layer.
 * That explodes at AI4S scale. We keep progressive disclosure's activation
 * semantics (body on Skill call) but shrink the discovery/access set.
 */

import type { Skill } from "../../types/types.js";
import type { SessionScientificState } from "./types/scientificTypes.js";
import { getGatedSkills } from "./registry.js";
import { retrieveSkills } from "./retrieve.js";
import { expandWithContrast } from "./contrast.js";

/** High-accuracy plateau from Li 2026. Prompt listing must stay here. */
export const SUBAGENT_SKILL_LISTING_CAP = 20;

/** Onset of the phase transition. Authorized invoke+search must not exceed this. */
export const SUBAGENT_SKILL_ACCESS_CAP = 50;

export function getSubagentSkillAccessCap(): number {
  const raw = process.env["EASY_AGENT_SUBAGENT_SKILL_ACCESS_CAP"];
  if (raw) {
    const n = Number.parseInt(raw, 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return SUBAGENT_SKILL_ACCESS_CAP;
}

export function getSubagentSkillListingCap(): number {
  const raw = process.env["EASY_AGENT_SUBAGENT_SKILL_LISTING_CAP"];
  if (raw) {
    const n = Number.parseInt(raw, 10);
    if (Number.isFinite(n) && n > 0) return Math.min(n, getSubagentSkillAccessCap());
  }
  return Math.min(SUBAGENT_SKILL_LISTING_CAP, getSubagentSkillAccessCap());
}

export interface SubagentSkillSet {
  /** Gated candidates in the expert's groups (may be >> 50). */
  candidates: Skill[];
  /** Invoke + SkillSearch pool. length ≤ access cap. */
  accessSet: Skill[];
  /** Injected into the sub-agent system prompt. length ≤ listing cap. */
  listingSet: Skill[];
  /** True when candidates were cut down to form accessSet. */
  truncated: boolean;
}

export interface SelectSubagentSkillSetParams {
  groups: string[];
  prompt: string;
  sessionState?: SessionScientificState;
}

function skillKey(skill: Skill): string {
  return skill.skillId ?? skill.name;
}

function listingQuality(skill: Skill): number {
  let score = 0;
  if (skill.routingCard?.whenNotToUse) score += 3;
  if (skill.routingCard?.source && skill.routingCard.source !== "unroutable") score += 2;
  if ((skill.description ?? "").length >= 40) score += 1;
  return score;
}

function fillToCap(preferred: Skill[], rest: Skill[], cap: number): Skill[] {
  const out: Skill[] = [];
  const seen = new Set<string>();
  for (const skill of [...preferred, ...rest]) {
    const key = skillKey(skill);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(skill);
    if (out.length >= cap) break;
  }
  return out;
}

/**
 * Build the per-turn working set for an expert sub-agent.
 * Same prompt + registry + session state ⇒ same accessSet (deterministic).
 */
export function selectSubagentSkillSet(params: SelectSubagentSkillSetParams): SubagentSkillSet {
  const { groups, prompt, sessionState } = params;
  const accessCap = getSubagentSkillAccessCap();
  const listingCap = getSubagentSkillListingCap();

  const { skills: candidates } = getGatedSkills(groups, sessionState);
  const truncated = candidates.length > accessCap;

  let accessSet: Skill[];
  if (!truncated) {
    accessSet = candidates;
  } else {
    const retrieved = retrieveSkills(candidates, prompt, accessCap).map((h) => h.skill);
    const leftover = candidates
      .filter((s) => !retrieved.some((r) => skillKey(r) === skillKey(s)))
      .sort((a, b) => a.name.localeCompare(b.name));
    const seeded = fillToCap(retrieved, leftover, accessCap);
    const expanded = expandWithContrast(seeded, candidates);
    accessSet = fillToCap(seeded, expanded, accessCap);
  }

  const listingSet = [...accessSet]
    .sort((a, b) => listingQuality(b) - listingQuality(a) || a.name.localeCompare(b.name))
    .slice(0, Math.min(listingCap, accessSet.length));

  return { candidates, accessSet, listingSet, truncated };
}

export function skillAllowlistKeys(skills: Skill[]): Set<string> {
  const keys = new Set<string>();
  for (const skill of skills) {
    keys.add(skill.name);
    if (skill.skillId) keys.add(skill.skillId);
    for (const alias of skill.aliases ?? []) keys.add(alias);
  }
  return keys;
}
