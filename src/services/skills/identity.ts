/**
 * Skill identity: collapse exact-body clones into aliases and keep same-name
 * different-body files as variants instead of silently overwriting.
 */

import { createHash } from "node:crypto";
import type { Skill } from "../../types/types.js";

export interface IdentityCollapseResult {
  skills: Skill[];
  aliased: number;
  variants: number;
}

export function hashSkillBody(body: string): string {
  const normalized = body
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .toLowerCase();
  return createHash("sha256").update(normalized).digest("hex").slice(0, 16);
}

export function makeSkillId(skill: Pick<Skill, "source" | "group" | "name" | "pluginId">): string {
  const origin = skill.pluginId ?? skill.source;
  const group = skill.group ?? "global";
  return `${origin}:${group}:${skill.name}`;
}

function richer<T extends Skill>(a: T, b: T): T {
  const aLen = (a.frontmatter.description ?? a.description ?? "").length;
  const bLen = (b.frontmatter.description ?? b.description ?? "").length;
  if (a.source === "project" && b.source !== "project") return a;
  if (b.source === "project" && a.source !== "project") return b;
  return aLen >= bLen ? a : b;
}

export function collapseSkillIdentity(skills: Skill[]): IdentityCollapseResult {
  const byPath = new Map<string, Skill>();
  for (const skill of skills) {
    if (!byPath.has(skill.filePath)) byPath.set(skill.filePath, skill);
  }

  const withIds = [...byPath.values()].map((skill) => ({
    ...skill,
    skillId: skill.skillId ?? makeSkillId(skill),
    contentHash: hashSkillBody(skill.body),
  }));

  const byHash = new Map<string, typeof withIds>();
  for (const skill of withIds) {
    const arr = byHash.get(skill.contentHash) ?? [];
    arr.push(skill);
    byHash.set(skill.contentHash, arr);
  }

  const collapsed: Skill[] = [];
  let aliased = 0;

  for (const group of byHash.values()) {
    if (group.length === 1) {
      collapsed.push({ ...group[0], aliases: group[0].aliases ?? [] });
      continue;
    }
    const canonical = group.reduce(richer);
    const aliases = new Set<string>(canonical.aliases ?? []);
    for (const extra of group) {
      if (extra.filePath === canonical.filePath) continue;
      aliases.add(extra.name);
      if (extra.skillId) aliases.add(extra.skillId);
      aliased += 1;
    }
    collapsed.push({ ...canonical, aliases: [...aliases] });
  }

  const byName = new Map<string, Skill[]>();
  for (const skill of collapsed) {
    const arr = byName.get(skill.name) ?? [];
    arr.push(skill);
    byName.set(skill.name, arr);
  }

  let variantCount = 0;
  const withVariants: Skill[] = [];
  for (const group of byName.values()) {
    if (group.length === 1) {
      withVariants.push({ ...group[0], variants: [] });
      continue;
    }
    variantCount += group.length;
    const uniqued = group.map((skill) => {
      const base = skill.skillId ?? makeSkillId(skill);
      const hash = skill.contentHash ?? hashSkillBody(skill.body);
      const uniqueId = base.includes(hash.slice(0, 8)) ? base : `${base}:${hash.slice(0, 8)}`;
      return { ...skill, skillId: uniqueId };
    });
    const ids = uniqued.map((s) => s.skillId!);
    for (const skill of uniqued) {
      withVariants.push({
        ...skill,
        variants: ids.filter((id) => id !== skill.skillId),
      });
    }
  }

  return { skills: withVariants, aliased, variants: variantCount };
}
