/**
 * Contrast families: when retrieval hits one member, expand the shortlist
 * with siblings and a pick/reject table.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import type { Skill } from "../../types/types.js";

export interface ContrastMember {
  pick_when: string;
  reject_when: string;
}

export interface ContrastFamily {
  id: string;
  members: Record<string, ContrastMember>;
}

let cachedFamilies: ContrastFamily[] | undefined;

function loadFamilies(): ContrastFamily[] {
  if (cachedFamilies) return cachedFamilies;
  const here = dirname(fileURLToPath(import.meta.url));
  const overlayPath = join(here, "overlays", "contrast-families.yaml");
  try {
    const raw = readFileSync(overlayPath, "utf-8");
    const parsed = parseYaml(raw) as { families?: ContrastFamily[] } | ContrastFamily[];
    cachedFamilies = Array.isArray(parsed) ? parsed : (parsed.families ?? []);
  } catch {
    cachedFamilies = [];
  }
  return cachedFamilies;
}

export function _resetContrastCacheForTests(): void {
  cachedFamilies = undefined;
}

export function findContrastFamily(skillName: string): ContrastFamily | undefined {
  return loadFamilies().find((f) => Object.prototype.hasOwnProperty.call(f.members, skillName));
}

export function expandWithContrast(hits: Skill[], catalog: Skill[]): Skill[] {
  const byName = new Map(catalog.map((s) => [s.name, s]));
  const out: Skill[] = [...hits];
  const seen = new Set(hits.map((s) => s.skillId ?? s.name));
  for (const hit of hits) {
    const family = findContrastFamily(hit.name);
    if (!family) continue;
    for (const memberName of Object.keys(family.members)) {
      const sibling = byName.get(memberName);
      const key = sibling?.skillId ?? sibling?.name;
      if (sibling && key && !seen.has(key)) {
        out.push(sibling);
        seen.add(key);
      }
    }
  }
  return out;
}

export function formatContrastTable(skillNames: string[]): string {
  const families = new Map<string, ContrastFamily>();
  for (const name of skillNames) {
    const fam = findContrastFamily(name);
    if (fam) families.set(fam.id, fam);
  }
  if (families.size === 0) return "";
  const lines: string[] = ["Contrast (pick one per family):"];
  for (const fam of families.values()) {
    lines.push(`Family ${fam.id}:`);
    for (const [name, spec] of Object.entries(fam.members)) {
      if (!skillNames.includes(name)) continue;
      lines.push(`- ${name}: pick when ${spec.pick_when}; reject when ${spec.reject_when}`);
    }
  }
  return lines.join("\n");
}
