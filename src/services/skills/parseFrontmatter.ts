/**
 * YAML frontmatter parser for SKILL.md files.
 *
 * Splits a `---\n...\n---\n<body>` document into its frontmatter object
 * (parsed with the `yaml` package) and the markdown body. Returns the body
 * unchanged when no frontmatter delimiters are present.
 *
 * Reference: claude-code-source-code/src/utils/frontmatterParser.ts (full
 * implementation has shell hooks + path splitting; we keep just the
 * structural split here and do field-by-field normalization in
 * loadSkillsDir.ts).
 */

import { parse as parseYaml } from "yaml";
import type { SkillFrontmatter } from "../../types/types.js";
import type {
  PreconditionStatus,
  ScaleBound,
} from "./types/scientificTypes.js";

export interface FrontmatterSplit {
  /** Raw frontmatter object (any YAML scalar / map / list). Empty object when absent. */
  raw: Record<string, unknown>;
  /** Markdown content with the frontmatter block stripped. */
  body: string;
  /** Set when YAML parsing failed; caller should warn + fall back to {}. */
  parseError?: string;
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

/**
 * Community SKILL.md files often start with an HTML copyright comment or a BOM
 * before the YAML fence. The original `^---` regex treated those as "no
 * frontmatter", so the real description was discarded and the copyright block
 * became the listing text.
 */
export function stripSkillPreamble(content: string): string {
  let s = content.replace(/^\uFEFF/, "");
  for (let i = 0; i < 8; i++) {
    const next = s.replace(/^\s*<!--[\s\S]*?-->\s*/, "");
    if (next === s) break;
    s = next;
  }
  return s.replace(/^\s+/, "");
}

/**
 * Split + parse a SKILL.md document.
 *
 * - Returns `{ raw: {}, body: <whole input> }` when no frontmatter is found.
 * - Never throws — invalid YAML is reported via `parseError` so the loader
 *   can log a warning and skip the skill rather than crashing startup.
 */
function recoverPartialFrontmatter(yamlText: string): Record<string, unknown> | undefined {
  const recovered: Record<string, unknown> = {};
  const name = yamlText.match(/^(?:name)\s*:\s*["']?([^\n"']+?)["']?\s*$/m);
  if (name?.[1]) recovered["name"] = name[1].trim();
  const desc = yamlText.match(/^(?:description)\s*:\s*["']?(.+?)["']?\s*$/m);
  if (desc?.[1]) recovered["description"] = desc[1].trim();
  const group = yamlText.match(/^(?:group)\s*:\s*["']?([^\n"']+?)["']?\s*$/m);
  if (group?.[1]) recovered["group"] = group[1].trim();
  return Object.keys(recovered).length > 0 ? recovered : undefined;
}

export function splitFrontmatter(content: string): FrontmatterSplit {
  const stripped = stripSkillPreamble(content);
  const match = stripped.match(FRONTMATTER_RE);
  if (!match) {
    return { raw: {}, body: content };
  }

  const [, yamlText, body] = match;
  try {
    const parsed = parseYaml(yamlText) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { raw: parsed as Record<string, unknown>, body };
    }
    // Frontmatter that isn't an object (e.g. `---\nfoo\n---`) is a config
    // bug, not a usable skill. Treat as parse failure so the user notices.
    return { raw: {}, body, parseError: "Frontmatter must be a YAML mapping (key: value)" };
  } catch (error: unknown) {
    const recovered = recoverPartialFrontmatter(yamlText);
    if (recovered) {
      return {
        raw: recovered,
        body,
        parseError: `${(error as Error).message} (recovered name/description)`,
      };
    }
    return {
      raw: {},
      body,
      parseError: (error as Error).message,
    };
  }
}

// ─── Field normalization ──────────────────────────────────────────────

function asString(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return undefined;
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === "string" ? item.trim() : undefined))
      .filter((item): item is string => Boolean(item));
  }
  if (typeof value === "string") {
    // CSV-style: "Read, Grep, Glob" or single value
    return value
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function asBoolean(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const v = value.trim().toLowerCase();
    return v === "true" || v === "yes" || v === "1";
  }
  return false;
}

/**
 * Extract the first non-empty paragraph from a markdown body. Used as a
 * fallback when the SKILL.md frontmatter has no `description`. Strips
 * leading H1/H2 headings so we don't show "# Code Review" as the desc.
 */
function isJunkFallbackLine(line: string): boolean {
  if (line.startsWith("<!--") || line.startsWith("-->")) return true;
  if (/copyright/i.test(line)) return true;
  if (/unauthorized copying/i.test(line)) return true;
  if (line.startsWith(">") && line.length < 80) return true;
  if (/^\*\*Step\s+\d+/i.test(line)) return true;
  if (/^#\s*copyright/i.test(line)) return true;
  if (/^<\/?[a-z][\s\S]*>$/i.test(line)) return true;
  return false;
}

export function extractFallbackDescription(body: string): string {
  const lines = body.split(/\r?\n/);
  const buf: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      if (buf.length > 0) break;
      continue;
    }
    // Skip leading headings — they're redundant with the skill name.
    if (buf.length === 0 && line.startsWith("#")) continue;
    if (isJunkFallbackLine(line)) continue;
    buf.push(line);
  }
  return buf.join(" ").replace(/\s+/g, " ").trim();
}

function normalizeEnvPreconditions(
  rawEnv: unknown,
): string[] | Record<string, string | boolean> | undefined {
  if (Array.isArray(rawEnv)) {
    const arr = asStringArray(rawEnv);
    return arr.length > 0 ? arr : undefined;
  }
  if (typeof rawEnv === "string") {
    const arr = asStringArray(rawEnv);
    return arr.length > 0 ? arr : undefined;
  }
  if (rawEnv && typeof rawEnv === "object") {
    const result: Record<string, string | boolean> = {};
    for (const [k, v] of Object.entries(rawEnv as Record<string, unknown>)) {
      if (typeof v === "boolean") {
        result[k] = v;
      } else if (typeof v === "string" || typeof v === "number") {
        result[k] = String(v);
      }
    }
    return Object.keys(result).length > 0 ? result : undefined;
  }
  return undefined;
}

function normalizePreconditions(rawPre: unknown): {
  preconditions?: SkillFrontmatter["preconditions"];
  status: PreconditionStatus;
} {
  if (rawPre === undefined || rawPre === null) {
    return { preconditions: undefined, status: "unverified" };
  }
  if (typeof rawPre !== "object" || Array.isArray(rawPre)) {
    return { preconditions: undefined, status: "unverified" };
  }
  const obj = rawPre as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.length === 0) {
    return { preconditions: {}, status: "none" };
  }

  const pre: NonNullable<SkillFrontmatter["preconditions"]> = {};

  // Rich environment preconditions
  const files = asStringArray(obj["files"] ?? obj["workspace_files"] ?? obj["workspace-files"]);
  if (files.length > 0) pre.files = files;

  const env = normalizeEnvPreconditions(obj["env"] ?? obj["env_vars"] ?? obj["env-vars"]);
  if (env) pre.env = env;

  const os = asStringArray(obj["os"] ?? obj["platforms"]);
  if (os.length > 0) {
    pre.os = os.length === 1 ? os[0] : os;
  }

  const tools = asStringArray(obj["tools"] ?? obj["required_tools"] ?? obj["required-tools"]);
  if (tools.length > 0) pre.tools = tools;

  const binaries = asStringArray(
    obj["binaries"] ?? obj["required_binaries"] ?? obj["required-binaries"],
  );
  if (binaries.length > 0) pre.binaries = binaries;

  // AI4S scientific preconditions (either nested under scientific or top-level)
  const sciSource =
    obj["scientific"] && typeof obj["scientific"] === "object" && !Array.isArray(obj["scientific"])
      ? (obj["scientific"] as Record<string, unknown>)
      : obj;

  if (sciSource["contract_version"]) pre.contract_version = asString(sciSource["contract_version"]);
  if (sciSource["category"]) pre.category = asString(sciSource["category"]);
  if (sciSource["search_scope"]) pre.search_scope = asStringArray(sciSource["search_scope"]);
  if (sciSource["confidence"]) pre.confidence = asString(sciSource["confidence"]);

  // accepts: { ligand: [...], receptor: [...] }
  if (
    sciSource["accepts"] &&
    typeof sciSource["accepts"] === "object" &&
    !Array.isArray(sciSource["accepts"])
  ) {
    const accObj = sciSource["accepts"] as Record<string, unknown>;
    pre.accepts = {};
    for (const [k, v] of Object.entries(accObj)) {
      pre.accepts[k] = asStringArray(v);
    }
  }

  // scale
  if (
    sciSource["scale"] &&
    typeof sciSource["scale"] === "object" &&
    !Array.isArray(sciSource["scale"])
  ) {
    pre.scale = sciSource["scale"] as Record<string, number | ScaleBound>;
  }

  // requires_tag
  if (
    sciSource["requires_tag"] &&
    typeof sciSource["requires_tag"] === "object" &&
    !Array.isArray(sciSource["requires_tag"])
  ) {
    pre.requires_tag = sciSource["requires_tag"] as Record<
      string,
      Record<string, string[] | string>
    >;
  }

  // requires_state
  if (sciSource["requires_state"]) {
    pre.requires_state = asStringArray(sciSource["requires_state"]);
  }

  // excludes
  if (
    sciSource["excludes"] &&
    typeof sciSource["excludes"] === "object" &&
    !Array.isArray(sciSource["excludes"])
  ) {
    const excObj = sciSource["excludes"] as Record<string, unknown>;
    pre.excludes = {};
    for (const [k, v] of Object.entries(excObj)) {
      pre.excludes[k] = asStringArray(v);
    }
  }

  if (sciSource["validated_against"] && typeof sciSource["validated_against"] === "object") {
    pre.validated_against = sciSource["validated_against"] as Record<string, string>;
  }

  return { preconditions: pre, status: "verified" };
}

/**
 * Normalize a raw YAML map into a `SkillFrontmatter`. Caller passes the
 * skill name (= dir name) so we can default-populate the `name` field, and
 * the markdown body so we can derive a fallback description.
 *
 * Unknown / deferred fields (model, effort, hooks, agent, shell, …) are
 * preserved untouched in `frontmatter.raw` so future stages can read them
 * without re-parsing the file.
 */
export function normalizeFrontmatter(
  raw: Record<string, unknown>,
  _body: string,
): SkillFrontmatter {
  const allowedTools = asStringArray(raw["allowed-tools"] ?? raw["allowedTools"]);
  const paths = asStringArray(raw["paths"]);
  const groups = asStringArray(raw["groups"] ?? raw["group"]);
  const group = groups.length > 0 ? groups[0] : asString(raw["group"]);
  const effortRaw = asString(raw["effort"])?.toLowerCase();
  const effort =
    effortRaw === "low" || effortRaw === "medium" || effortRaw === "high" || effortRaw === "max"
      ? effortRaw
      : undefined;
  const dependsOn = asStringArray(raw["depends_on"] ?? raw["depends-on"] ?? raw["dependsOn"]);

  const { preconditions, status: preconditionStatus } = normalizePreconditions(
    raw["preconditions"],
  );

  return {
    name: asString(raw["name"]),
    description: asString(raw["description"]),
    when_to_use: asString(raw["when_to_use"] ?? raw["whenToUse"]),
    allowedTools,
    argumentHint: asString(raw["argument-hint"] ?? raw["argumentHint"]),
    effort,
    disableModelInvocation: asBoolean(
      raw["disable-model-invocation"] ?? raw["disableModelInvocation"],
    ),
    paths: paths.length > 0 ? paths : undefined,
    group,
    groups: groups.length > 0 ? groups : undefined,
    depends_on: dependsOn.length > 0 ? dependsOn : undefined,
    produces_state: (() => {
      const produced = asStringArray(raw["produces_state"] ?? raw["produces-state"] ?? raw["producesState"]);
      return produced.length > 0 ? produced : undefined;
    })(),
    preconditions,
    preconditionStatus,
    hasForkContext: asString(raw["context"]) === "fork",
    raw,
  };
}

/**
 * Parse a full SKILL.md markdown string into normalized SkillFrontmatter and body.
 */
export function parseSkillFrontmatter(content: string): {
  frontmatter: SkillFrontmatter;
  body: string;
  parseError?: string;
} {
  const split = splitFrontmatter(content);
  const frontmatter = normalizeFrontmatter(split.raw, split.body);
  return {
    frontmatter,
    body: split.body,
    parseError: split.parseError,
  };
}


