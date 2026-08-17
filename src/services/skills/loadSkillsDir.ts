/**
 * Disk skill loader — discovers `<skillsDir>/<skill-name>/SKILL.md` files
 * across the user-global and project-local scopes, parses each one, and
 * dedupes via realpath() so symlink trees don't load the same skill twice.
 *
 * Scopes (precedence: project > user):
 *   1. ~/.easy-agent/skills/             (per-user)
 *   2. <cwd>/.easy-agent/skills/         (per-project)
 *
 * Reference: claude-code-source-code/src/skills/loadSkillsDir.ts
 *   - We mirror getFileIdentity() with `realpath()` for symlink dedupe.
 *   - We DROP the legacy `.md` flat files and the bundled / mcp / remote
 *     loaders — see DEVELOPMENT-PLAN §17.6.1 for the deferral rationale.
 */

import * as fs from "node:fs/promises";
import * as path from "node:path";
import { getEasyAgentPath, getProjectEasyAgentDir } from "../../utils/paths.js";
import {
  extractFallbackDescription,
  normalizeFrontmatter,
  splitFrontmatter,
} from "./parseFrontmatter.js";
import type { Skill, SkillSource } from "../../types/types.js";
import { applyRoutingCard } from "./routingCard.js";
import { collapseSkillIdentity } from "./identity.js";
import { applyContractOverlays } from "./contractOverlay.js";
import { applyCleanedCards } from "./cleanCards.js";
import { applyGroupOverlays } from "./groupOverlay.js";

const SKILL_FILE = "SKILL.md";

/** ~/.easy-agent/skills */
export function getUserSkillsDir(): string {
  return getEasyAgentPath("skills");
}

/** <cwd>/.easy-agent/skills */
export function getProjectSkillsDir(cwd: string): string {
  return path.join(getProjectEasyAgentDir(cwd), "skills");
}

interface LoadedFromDir {
  skills: Skill[];
  warnings: string[];
}

interface SkillFolderMatch {
  skillDir: string;
  inferredGroup?: string;
}

/** Recursively find directories containing SKILL.md up to maxDepth. */
async function findSkillDirs(
  baseDir: string,
  currentDir: string,
  currentDepth: number,
  maxDepth: number,
): Promise<SkillFolderMatch[]> {
  const matches: SkillFolderMatch[] = [];
  try {
    const hasOwnSkill = await fs
      .stat(path.join(currentDir, SKILL_FILE))
      .then((s) => s.isFile())
      .catch(() => false);

    if (hasOwnSkill) {
      const rel = path.relative(baseDir, currentDir);
      const parts = rel.split(/[\\/]/).filter(Boolean);
      // In a subfolder hierarchy like <baseDir>/<group>/<skillName>, the top subfolder is the inferred group
      const inferredGroup = parts.length > 1 ? parts[0] : undefined;
      matches.push({ skillDir: currentDir, inferredGroup });
      return matches;
    }

    if (currentDepth >= maxDepth) return matches;

    const dirents = await fs.readdir(currentDir, { withFileTypes: true });
    for (const d of dirents) {
      if (d.isDirectory() && !d.name.startsWith(".") && d.name !== "node_modules") {
        const sub = await findSkillDirs(
          baseDir,
          path.join(currentDir, d.name),
          currentDepth + 1,
          maxDepth,
        );
        matches.push(...sub);
      }
    }
  } catch {
    // Ignore read errors for inaccessible folders
  }
  return matches;
}

/**
 * Walk one skills directory, returning every parseable skill it contains.
 * Supports recursive discovery for grouped / nested skill libraries.
 */
async function loadFromOneDir(dir: string, source: SkillSource): Promise<LoadedFromDir> {
  const stat = await fs.stat(dir).catch(() => null);
  if (!stat || !stat.isDirectory()) {
    return { skills: [], warnings: [] };
  }

  const out: Skill[] = [];
  const warnings: string[] = [];
  const skillMatches = await findSkillDirs(dir, dir, 0, 4);

  for (const { skillDir, inferredGroup } of skillMatches) {
    const dirName = path.basename(skillDir);
    const filePath = path.join(skillDir, SKILL_FILE);

    let raw: string;
    try {
      raw = await fs.readFile(filePath, "utf-8");
    } catch (error: unknown) {
      const err = error as NodeJS.ErrnoException;
      if (err?.code !== "ENOENT") {
        warnings.push(`[skills] Skipping ${skillDir}: ${(error as Error).message}`);
      }
      continue;
    }

    const split = splitFrontmatter(raw);
    if (split.parseError && Object.keys(split.raw).length === 0) {
      warnings.push(`[skills] Skipping ${dirName}: invalid frontmatter (${split.parseError})`);
      continue;
    }
    if (split.parseError) {
      warnings.push(`[skills] Recovered ${dirName} despite invalid YAML (${split.parseError})`);
    }
    const frontmatter = normalizeFrontmatter(split.raw, split.body);

    // Resolve to canonical paths for symlink dedupe (handled by caller).
    const realFile = await fs.realpath(filePath).catch(() => filePath);
    const realDir = await fs.realpath(skillDir).catch(() => skillDir);

    const name = frontmatter.name ?? dirName;
    const description = frontmatter.description ?? extractFallbackDescription(split.body) ?? name;
    const effectiveGroup = frontmatter.group ?? inferredGroup;
    const effectiveGroups = frontmatter.groups ?? (effectiveGroup ? [effectiveGroup] : undefined);

    out.push(
      applyRoutingCard({
        name,
        description,
        whenToUse: frontmatter.when_to_use,
        group: effectiveGroup,
        groups: effectiveGroups,
        depends_on: frontmatter.depends_on,
        produces_state: frontmatter.produces_state,
        preconditions: frontmatter.preconditions,
        preconditionStatus: frontmatter.preconditionStatus,
        body: split.body,
        filePath: realFile,
        baseDir: realDir,
        source,
        frontmatter: {
          ...frontmatter,
          group: effectiveGroup,
          groups: effectiveGroups,
        },
      }),
    );
  }

  const identity = collapseSkillIdentity(out);
  if (identity.aliased > 0 || identity.variants > 0) {
    warnings.push(
      `[skills] identity: kept ${identity.skills.length} unique skills, collapsed ${identity.aliased} exact-body aliases, retained ${identity.variants} same-name variants`,
    );
  }
  return {
    skills: applyCleanedCards(applyContractOverlays(applyGroupOverlays(identity.skills))),
    warnings,
  };
}

export interface LoadAllSkillsResult {
  skills: Skill[];
  warnings: string[];
}

/**
 * Stage 35: load skills from ONE arbitrary directory (e.g. a plugin's
 * `skills/` dir). Reuses the same parser + realpath dedupe as the built-in
 * user/project scopes — the Plugin Loader must never re-implement parsing.
 */
export async function loadSkillsFromDir(
  dir: string,
  source: SkillSource,
): Promise<LoadAllSkillsResult> {
  const { skills, warnings } = await loadFromOneDir(dir, source);
  return { skills, warnings };
}

/**
 * Load every skill from user + project scopes, applying:
 *   1. realpath() dedupe (same SKILL.md reachable via two symlinks → one entry)
 *   2. identity collapse (realpath → body-hash aliases → same-name variants)
 *
 * Same-name different-body skills are kept as variants. Exact-body clones
 * become aliases on a single canonical skill. Project no longer silently
 * overwrites a distinct user implementation.
 */
export async function loadAllSkills(cwd: string): Promise<LoadAllSkillsResult> {
  const userDir = getUserSkillsDir();
  const projectDir = getProjectSkillsDir(cwd);

  const [userResult, projectResult] = await Promise.all([
    loadFromOneDir(userDir, "user"),
    loadFromOneDir(projectDir, "project"),
  ]);

  const identity = collapseSkillIdentity([...userResult.skills, ...projectResult.skills]);
  const warnings = [...userResult.warnings, ...projectResult.warnings];
  if (identity.aliased > 0 || identity.variants > 0) {
    warnings.push(
      `[skills] identity: kept ${identity.skills.length} unique skills, collapsed ${identity.aliased} exact-body aliases, retained ${identity.variants} same-name variants`,
    );
  }

  return {
    skills: applyCleanedCards(applyContractOverlays(applyGroupOverlays(identity.skills))),
    warnings,
  };
}
