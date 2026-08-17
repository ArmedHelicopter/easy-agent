import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import type { Skill } from "../../types/types.js";

let cached: Record<string, string> | undefined;

function loadAssignments(): Record<string, string> {
  if (cached) return cached;
  const here = dirname(fileURLToPath(import.meta.url));
  const overlayPath = join(here, "overlays", "groups-semantic.yaml");
  try {
    const raw = parseYaml(readFileSync(overlayPath, "utf-8")) as {
      assignments?: Record<string, string>;
    };
    cached = raw.assignments ?? {};
  } catch {
    cached = {};
  }
  return cached;
}

export function _resetGroupOverlayForTests(): void {
  cached = undefined;
}

function overlayKeys(skill: Skill): string[] {
  const keys = [skill.name, skill.frontmatter.name];
  const rawId = skill.frontmatter.raw?.["id"];
  if (typeof rawId === "string") keys.push(rawId);
  const dir = skill.baseDir.replace(/\\/g, "/").split("/").pop();
  if (dir) keys.push(dir);
  return keys.filter((k): k is string => Boolean(k));
}

/** Overlay wins over folder-inferred group. Does not edit community files. */
export function applyGroupOverlays(skills: Skill[]): Skill[] {
  const assignments = loadAssignments();
  return skills.map((skill) => {
    const next = overlayKeys(skill)
      .map((key) => assignments[key])
      .find((group) => Boolean(group));
    if (!next) return skill;
    const already = (skill.groups ?? (skill.group ? [skill.group] : [])).includes(next);
    if (already && skill.group === next) return skill;
    return {
      ...skill,
      group: next,
      groups: [next],
      frontmatter: { ...skill.frontmatter, group: next, groups: [next] },
    };
  });
}
