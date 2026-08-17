import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import type { Skill, RichPreconditions } from "../../types/types.js";
import type { PreconditionStatus } from "./types/scientificTypes.js";

interface OverlayEntry {
  preconditionStatus?: PreconditionStatus;
  produces_state?: string[];
  preconditions?: RichPreconditions;
}

let cached: Record<string, OverlayEntry> | undefined;

function loadOverlay(): Record<string, OverlayEntry> {
  if (cached) return cached;
  const here = dirname(fileURLToPath(import.meta.url));
  const overlayPath = join(here, "overlays", "contracts-docking.yaml");
  try {
    const raw = parseYaml(readFileSync(overlayPath, "utf-8")) as {
      skills?: Record<string, OverlayEntry>;
    };
    cached = raw.skills ?? {};
  } catch {
    cached = {};
  }
  return cached;
}

export function _resetContractOverlayForTests(): void {
  cached = undefined;
}

export function applyContractOverlays(skills: Skill[]): Skill[] {
  const overlay = loadOverlay();
  return skills.map((skill) => {
    const entry = overlay[skill.name];
    if (!entry) return skill;
    return {
      ...skill,
      produces_state: entry.produces_state ?? skill.produces_state,
      preconditions: { ...skill.preconditions, ...entry.preconditions },
      preconditionStatus: entry.preconditionStatus ?? skill.preconditionStatus,
      frontmatter: {
        ...skill.frontmatter,
        produces_state: entry.produces_state ?? skill.frontmatter.produces_state,
        preconditions: { ...skill.frontmatter.preconditions, ...entry.preconditions },
        preconditionStatus: entry.preconditionStatus ?? skill.frontmatter.preconditionStatus,
      },
    };
  });
}
