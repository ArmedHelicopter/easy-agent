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
  ScientificPreconditions,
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
 * Split + parse a SKILL.md document.
 *
 * - Returns `{ raw: {}, body: <whole input> }` when no frontmatter is found.
 * - Never throws — invalid YAML is reported via `parseError` so the loader
 *   can log a warning and skip the skill rather than crashing startup.
 */
export function splitFrontmatter(content: string): FrontmatterSplit {
  const match = content.match(FRONTMATTER_RE);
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
    buf.push(line);
  }
  return buf.join(" ").replace(/\s+/g, " ").trim();
}

function normalizePreconditions(rawPre: unknown): {
  preconditions?: ScientificPreconditions;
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

  const pre: ScientificPreconditions = {
    contract_version: asString(obj["contract_version"]),
    category: asString(obj["category"]),
    search_scope: obj["search_scope"] ? asStringArray(obj["search_scope"]) : undefined,
    confidence: asString(obj["confidence"]),
  };

  // accepts: { ligand: [...], receptor: [...] }
  if (obj["accepts"] && typeof obj["accepts"] === "object" && !Array.isArray(obj["accepts"])) {
    const accObj = obj["accepts"] as Record<string, unknown>;
    pre.accepts = {};
    for (const [k, v] of Object.entries(accObj)) {
      pre.accepts[k] = asStringArray(v);
    }
  }

  // scale
  if (obj["scale"] && typeof obj["scale"] === "object" && !Array.isArray(obj["scale"])) {
    pre.scale = obj["scale"] as Record<string, number | ScaleBound>;
  }

  // requires_tag
  if (
    obj["requires_tag"] &&
    typeof obj["requires_tag"] === "object" &&
    !Array.isArray(obj["requires_tag"])
  ) {
    pre.requires_tag = obj["requires_tag"] as Record<string, Record<string, string[] | string>>;
  }

  // requires_state
  if (obj["requires_state"]) {
    pre.requires_state = asStringArray(obj["requires_state"]);
  }

  // excludes
  if (obj["excludes"] && typeof obj["excludes"] === "object" && !Array.isArray(obj["excludes"])) {
    const excObj = obj["excludes"] as Record<string, unknown>;
    pre.excludes = {};
    for (const [k, v] of Object.entries(excObj)) {
      pre.excludes[k] = asStringArray(v);
    }
  }

  if (obj["validated_against"] && typeof obj["validated_against"] === "object") {
    pre.validated_against = obj["validated_against"] as Record<string, string>;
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
    preconditions,
    preconditionStatus,
    hasForkContext: asString(raw["context"]) === "fork",
    raw,
  };
}
