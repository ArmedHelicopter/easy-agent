/**
 * In-process BM25-style skill retrieval over name, routing card, description,
 * and the first 4k characters of the skill body.
 */

import type { Skill } from "../../types/types.js";

export interface RetrieveHit {
  skill: Skill;
  score: number;
}

const BODY_CHARS = 4000;

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fff]+/)
    .filter((t) => t.length >= 2);
}

function fieldText(skill: Skill): { name: string; meta: string; body: string } {
  const card = skill.routingCard;
  const meta = [
    skill.whenToUse ?? "",
    card?.whenToUse ?? "",
    card?.stack ?? "",
    (card?.inputs ?? []).join(" "),
    skill.preconditions?.accepts ? JSON.stringify(skill.preconditions.accepts) : "",
    (skill.preconditions?.requires_state ?? []).join(" "),
  ].join(" ");
  return {
    name: `${skill.name} ${skill.skillId ?? ""} ${(skill.aliases ?? []).join(" ")}`,
    meta,
    body: skill.body.slice(0, BODY_CHARS),
  };
}

export function retrieveSkills(skills: Skill[], query: string, limit = 20): RetrieveHit[] {
  const qTokens = tokenize(query);
  if (qTokens.length === 0 || skills.length === 0) return [];

  const scored = skills.map((skill) => {
    const fields = fieldText(skill);
    const nameToks = tokenize(fields.name);
    const metaToks = tokenize(fields.meta);
    const bodyToks = tokenize(fields.body);
    let score = 0;
    for (const tok of qTokens) {
      if (nameToks.includes(tok)) score += 12;
      if (skill.name.toLowerCase() === tok) score += 20;
      if (metaToks.includes(tok)) score += 5;
      if (bodyToks.includes(tok)) score += 3;
    }
    return { skill, score };
  });

  return scored
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name))
    .slice(0, limit);
}

/** Legacy bag-of-words scorer kept as the Phase 0 baseline. */
export function scoreSkillBagOfWords(skill: Skill, tokens: string[]): number {
  let score = 0;
  const nameLower = skill.name.toLowerCase();
  const descLower = skill.description.toLowerCase();
  const whenLower = (skill.whenToUse ?? "").toLowerCase();
  for (const token of tokens) {
    if (!token) continue;
    if (nameLower === token) score += 20;
    else if (nameLower.includes(token)) score += 10;
    if (whenLower.includes(token)) score += 5;
    if (descLower.includes(token)) score += 2;
  }
  return score;
}
