/**
 * Skill Precondition Evaluator.
 *
 * Deterministically evaluates rich workspace preconditions (files, env vars,
 * OS platform, required tools, required binaries), dependency DAG prerequisites,
 * and AI4S scientific contracts for skill discovery filtering and execution gating.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { Skill } from "../../types/types.js";
import { evaluateSkillPreconditions as evaluateScientificPreconditions } from "./typeChecker.js";
import type { SessionScientificState } from "./types/scientificTypes.js";

export interface SkillEvaluationContext {
  /** Current working directory (defaults to process.cwd()) */
  cwd?: string;
  /** Environment variables to check against (defaults to process.env) */
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>;
  /** Operating system platform to check against (defaults to process.platform) */
  platform?: NodeJS.Platform | string;
  /** Set of currently available/enabled tool names */
  availableTools?: Set<string> | string[];
  /** Set of available binary executables on PATH */
  availableBinaries?: Set<string> | string[];
  /** Set of available/satisfied prerequisite skill names */
  availableSkills?: Set<string> | string[] | Map<string, Skill>;
  /** Active scientific session state (for AI4S domain contracts) */
  sessionScientificState?: SessionScientificState;
  /** Optional custom file checker hook for mock/test environments */
  customFileChecker?: (filePath: string, cwd: string) => boolean;
}

export interface SkillPreconditionCheckResult {
  skillName: string;
  isValid: boolean;
  status: "valid" | "gated" | "unverified";
  unmetReasons: string[];
  softWarnings: string[];
}

/** Cache binary existence on PATH to avoid redundant filesystem scans */
const binaryExistenceCache = new Map<string, boolean>();

function normalizePlatform(p: string): string {
  const lower = p.trim().toLowerCase();
  if (lower === "windows" || lower === "win") return "win32";
  if (lower === "macos" || lower === "mac" || lower === "osx") return "darwin";
  return lower;
}

/**
 * Check if an executable binary exists on the system PATH.
 */
export function isBinaryOnPath(
  binary: string,
  env: Record<string, string | undefined> = process.env,
  platform: string = process.platform,
): boolean {
  const cacheKey = `${binary}:${platform}:${env.PATH ?? ""}`;
  if (binaryExistenceCache.has(cacheKey)) {
    return binaryExistenceCache.get(cacheKey)!;
  }

  const pathVar = env.PATH ?? env.Path ?? "";
  if (!pathVar) {
    binaryExistenceCache.set(cacheKey, false);
    return false;
  }

  const isWin = normalizePlatform(platform) === "win32";
  const pathDelimiter = isWin ? ";" : ":";
  const dirs = pathVar.split(pathDelimiter).filter(Boolean);

  const extensions = isWin
    ? (env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM;.PS1")
        .split(";")
        .map((e) => e.toLowerCase())
    : [""];

  // If binary already has an extension or absolute path
  const hasExt = isWin && path.extname(binary).length > 0;

  for (const dir of dirs) {
    if (hasExt || !isWin) {
      const fullPath = path.join(dir, binary);
      try {
        if (fs.existsSync(fullPath)) {
          binaryExistenceCache.set(cacheKey, true);
          return true;
        }
      } catch {
        // Ignore access errors
      }
    } else {
      for (const ext of extensions) {
        const fullPath = path.join(dir, binary.endsWith(ext) ? binary : `${binary}${ext}`);
        try {
          if (fs.existsSync(fullPath)) {
            binaryExistenceCache.set(cacheKey, true);
            return true;
          }
        } catch {
          // Ignore access errors
        }
      }
    }
  }

  binaryExistenceCache.set(cacheKey, false);
  return false;
}

/**
 * Clear the binary PATH existence cache (useful for tests).
 */
export function clearBinaryPathCache(): void {
  binaryExistenceCache.clear();
}

/**
 * Evaluates all preconditions (files, env, os, tools, binaries, DAG prerequisites, and scientific contracts)
 * for a skill against the provided evaluation context.
 */
export function evaluateSkillPreconditions(
  skill: Skill,
  context: SkillEvaluationContext = {},
): SkillPreconditionCheckResult {
  const skillName = skill.name;
  const cwd = path.resolve(context.cwd ?? process.cwd());
  const env = context.env ?? process.env;
  const platform = context.platform ?? process.platform;
  const currentPlatform = normalizePlatform(platform);

  const unmetReasons: string[] = [];
  const softWarnings: string[] = [];

  const pre = skill.frontmatter.preconditions ?? skill.preconditions;
  const dependsOn = skill.depends_on ?? skill.frontmatter.depends_on;

  // If skill has unverified status and no preconditions or depends_on
  if (
    (!pre || skill.preconditionStatus === "unverified" || skill.preconditionStatus === "none") &&
    (!dependsOn || dependsOn.length === 0)
  ) {
    if (skill.preconditionStatus === "unverified") {
      softWarnings.push("Skill has unverified preconditions contract");
    }
    return {
      skillName,
      isValid: true,
      status: skill.preconditionStatus === "none" ? "valid" : "unverified",
      unmetReasons: [],
      softWarnings,
    };
  }

  // ─── 1. Prerequisite Skills (depends_on) ───────────────────────────
  if (dependsOn && dependsOn.length > 0) {
    if (context.availableSkills) {
      let availableSkillNames: Set<string>;
      if (context.availableSkills instanceof Set) {
        availableSkillNames = context.availableSkills;
      } else if (Array.isArray(context.availableSkills)) {
        availableSkillNames = new Set(context.availableSkills);
      } else {
        availableSkillNames = new Set(context.availableSkills.keys());
      }

      for (const dep of dependsOn) {
        if (!availableSkillNames.has(dep)) {
          unmetReasons.push(`Unmet prerequisite skill: "${dep}"`);
        }
      }
    } else {
      for (const dep of dependsOn) {
        unmetReasons.push(`Unmet prerequisite skill: "${dep}"`);
      }
    }
  }

  if (pre) {
    // ─── 2. Workspace Files Preconditions (files) ──────────────────────
    if (pre.files && pre.files.length > 0) {
      for (const filePattern of pre.files) {
        if (!filePattern || typeof filePattern !== "string") continue;

        // Security check: disallow path traversal escaping cwd
        const resolvedPath = path.resolve(cwd, filePattern);
        const rel = path.relative(cwd, resolvedPath);
        if (rel.startsWith("..") || path.isAbsolute(filePattern)) {
          // If absolute outside cwd or starts with ..
          if (!resolvedPath.startsWith(cwd)) {
            unmetReasons.push(
              `Workspace file pattern "${filePattern}" attempts path traversal outside workspace boundary`,
            );
            continue;
          }
        }

        if (context.customFileChecker) {
          if (!context.customFileChecker(filePattern, cwd)) {
            unmetReasons.push(`Missing required workspace file: "${filePattern}"`);
          }
        } else {
          // Simple direct path check or glob support
          let exists = false;
          try {
            if (fs.existsSync(resolvedPath)) {
              exists = true;
            } else if (filePattern.includes("*") || filePattern.includes("?")) {
              // Basic glob matching within parent directory
              const dirname = path.dirname(resolvedPath);
              const basenamePattern = path.basename(filePattern);
              if (fs.existsSync(dirname)) {
                const files = fs.readdirSync(dirname);
                const regexPattern = new RegExp(
                  "^" +
                    basenamePattern
                      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
                      .replace(/\*/g, ".*")
                      .replace(/\?/g, ".") +
                    "$",
                );
                exists = files.some((f) => regexPattern.test(f));
              }
            }
          } catch {
            exists = false;
          }

          if (!exists) {
            unmetReasons.push(`Missing required workspace file: "${filePattern}"`);
          }
        }
      }
    }

    // ─── 3. Environment Variable Preconditions (env) ───────────────────
    if (pre.env) {
      if (Array.isArray(pre.env)) {
        for (const envKey of pre.env) {
          const val = env[envKey];
          if (val === undefined || val === "") {
            unmetReasons.push(`Missing required environment variable: "${envKey}"`);
          }
        }
      } else if (typeof pre.env === "object") {
        for (const [envKey, expectedVal] of Object.entries(pre.env)) {
          const actualVal = env[envKey];
          if (typeof expectedVal === "boolean") {
            const isTruthy =
              actualVal !== undefined &&
              actualVal !== "" &&
              actualVal !== "0" &&
              actualVal.toLowerCase() !== "false";
            if (expectedVal && !isTruthy) {
              unmetReasons.push(`Required environment variable "${envKey}" is not enabled`);
            } else if (!expectedVal && isTruthy) {
              unmetReasons.push(`Environment variable "${envKey}" must be disabled`);
            }
          } else if (typeof expectedVal === "string") {
            if (actualVal !== expectedVal) {
              unmetReasons.push(
                `Environment variable "${envKey}" expected "${expectedVal}", got "${actualVal ?? "<undefined>"}"`,
              );
            }
          }
        }
      }
    }

    // ─── 4. Operating System Constraints (os) ──────────────────────────
    if (pre.os) {
      const allowedPlatforms = Array.isArray(pre.os)
        ? pre.os.map(normalizePlatform)
        : [normalizePlatform(pre.os)];

      if (!allowedPlatforms.includes(currentPlatform)) {
        const expectedDisplay = Array.isArray(pre.os) ? pre.os.join(", ") : pre.os;
        unmetReasons.push(
          `Unsupported operating system "${platform}" (requires: ${expectedDisplay})`,
        );
      }
    }

    // ─── 5. Required Tools Preconditions (tools) ───────────────────────
    if (pre.tools && pre.tools.length > 0) {
      if (context.availableTools) {
        const toolSet =
          context.availableTools instanceof Set
            ? context.availableTools
            : new Set(context.availableTools);

        for (const requiredTool of pre.tools) {
          if (!toolSet.has(requiredTool)) {
            unmetReasons.push(`Required tool "${requiredTool}" is not available`);
          }
        }
      } else {
        for (const requiredTool of pre.tools) {
          unmetReasons.push(`Required tool "${requiredTool}" is not available`);
        }
      }
    }

    // ─── 6. Required Binary Executables (binaries) ──────────────────────
    if (pre.binaries && pre.binaries.length > 0) {
      if (context.availableBinaries) {
        const binarySet =
          context.availableBinaries instanceof Set
            ? context.availableBinaries
            : new Set(context.availableBinaries);

        for (const bin of pre.binaries) {
          if (!binarySet.has(bin)) {
            unmetReasons.push(`Required binary executable "${bin}" is not found on system PATH`);
          }
        }
      } else {
        for (const bin of pre.binaries) {
          if (!isBinaryOnPath(bin, env as Record<string, string | undefined>, platform)) {
            unmetReasons.push(`Required binary executable "${bin}" is not found on system PATH`);
          }
        }
      }
    }

    // ─── 7. AI4S Scientific Contracts Preconditions ────────────────────
    if (
      context.sessionScientificState &&
      (pre.category ||
        pre.search_scope ||
        pre.accepts ||
        pre.scale ||
        pre.requires_tag ||
        pre.requires_state ||
        pre.excludes)
    ) {
      const sciResult = evaluateScientificPreconditions(skill, context.sessionScientificState);
      if (!sciResult.isValid) {
        unmetReasons.push(...sciResult.rejectionReasons);
      }
      softWarnings.push(...sciResult.softWarnings);
    }
  }

  const isValid = unmetReasons.length === 0;
  return {
    skillName,
    isValid,
    status: isValid ? "valid" : "gated",
    unmetReasons,
    softWarnings,
  };
}
