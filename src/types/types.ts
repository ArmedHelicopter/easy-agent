/**
 * Skill type definitions.
 *
 * A "Skill" is a Markdown file with YAML frontmatter describing a reusable
 * workflow. Compared to a Tool (TypeScript code), a Skill is a *declarative*
 * unit: prompt + permission config. The Skill body becomes a UserMessage at
 * invocation time, instructing the model how to perform a complex task.
 *
 * Stage 17 supports a subset of the source-code frontmatter fields. The full
 * field list (model/effort/context=fork/agent/hooks/shell/...) is parsed but
 * ignored for now — see DEVELOPMENT-PLAN §17.6.1 for the deferral rationale.
 */

import type {
  ScientificPreconditions,
  PreconditionStatus,
} from "../services/skills/types/scientificTypes.js";

export type RoutingCardSource = "frontmatter" | "body" | "distilled" | "cleaned" | "unroutable";

export interface SkillRoutingCard {
  purpose: string;
  whenToUse: string;
  whenNotToUse: string;
  inputs: string[];
  stack: string;
  source: RoutingCardSource;
  differsFrom?: Record<string, string>;
}

/** Where a skill was loaded from. Affects override priority and display. */
export type SkillSource = "user" | "project" | "plugin";

/**
 * Rich activation preconditions supported in SKILL.md frontmatter.
 */
export interface SkillPreconditions {
  /** Workspace file paths or glob patterns required to exist relative to cwd */
  files?: string[];
  /** Required environment variable names or key-value constraints */
  env?: string[] | Record<string, string | boolean>;
  /** Supported OS platforms (e.g. "darwin", "linux", "win32") */
  os?: string[] | string;
  /** Built-in or MCP tool names required to be registered and enabled */
  tools?: string[];
  /** Binary executables required on system PATH */
  binaries?: string[];
  /** AI4S scientific domain precondition contract */
  scientific?: ScientificPreconditions;
}

/** Unified rich and scientific preconditions type */
export type RichPreconditions = SkillPreconditions & ScientificPreconditions;

/** Raw frontmatter keys we read in this stage. Other keys are preserved in `frontmatter` for forward compat. */
export interface SkillFrontmatter {
  /** Display name (defaults to dirname). */
  name?: string;
  /** Short one-line description for the discovery listing. */
  description?: string;
  /** Hint to the model about WHEN to use this skill — appended to description. */
  when_to_use?: string;
  /**
   * Allowed-tools whitelist. When the skill executes, these tool names are
   * temporarily added to session-allow rules so the skill can run without
   * interruption. Always an array post-parse.
   */
  allowedTools: string[];
  /** UI hint for arguments (e.g. `<file-or-dir>`). */
  argumentHint?: string;
  /**
   * Stage 34: reasoning-effort level (maps to output_config.effort for
   * Anthropic). When a skill declares `effort:`, invoking it sets the
   * session effort. Undefined leaves the session/model default in place.
   */
  effort?: "low" | "medium" | "high" | "max";
  /** When true, skill is hidden from the AI listing. User can still /name. */
  disableModelInvocation: boolean;
  /**
   * Conditional activation patterns (gitignore-style). When non-empty the
   * skill is NOT in the discovery listing until a matching file path is
   * touched by Read/Write/Edit/Glob.
   */
  paths?: string[];
  /**
   * Expert skill groups this skill belongs to (e.g. "code-quality", "docs").
   * Grouped skills are lazily loaded into authorized expert sub-agents
   * instead of being injected globally into the main agent context.
   */
  group?: string;
  groups?: string[];
  /**
   * List of skill names that must be loaded and available prior to execution.
   */
  depends_on?: string[];
  /** Pipeline tags written to session state after a successful Skill invocation. */
  produces_state?: string[];
  /**
   * AI4S scientific and rich environment activation preconditions.
   */
  preconditions?: RichPreconditions;
  /** Status of preconditions: verified (has contract), none (explicitly empty), unverified (missing). */
  preconditionStatus: PreconditionStatus;
  /** Whether the source file declared `context: fork` — currently rejected at exec. */
  hasForkContext: boolean;
  /** Untouched frontmatter (sans the ones above) for future expansion. */
  raw: Record<string, unknown>;
}

/** A loaded skill, ready to be matched and invoked. */
export interface Skill {
  /** Unique identifier — also the path slug used in `/name`. Defaults to dirname. */
  name: string;
  /** Final description shown in discovery (frontmatter desc OR first markdown paragraph). */
  description: string;
  /** Optional when-to-use hint, appended to description in the listing. */
  whenToUse?: string;
  /** Primary expert group if set. */
  group?: string;
  /** All expert groups this skill belongs to. */
  groups?: string[];
  /** Prerequisite skills required for execution. */
  depends_on?: string[];
  /**
   * Pipeline tags this skill adds to SessionScientificState on successful
   * invocation (e.g. pocket_defined, charges_assigned).
   */
  produces_state?: string[];
  /** Preconditions contract if declared. */
  preconditions?: RichPreconditions;
  /** Preconditions status (verified / none / unverified). */
  preconditionStatus: PreconditionStatus;
  /** Markdown body without the YAML frontmatter. */
  body: string;
  /** Absolute path to the SKILL.md file (after symlink resolution). */
  filePath: string;
  /** Absolute path to the directory containing SKILL.md (`${CLAUDE_SKILL_DIR}` value). */
  baseDir: string;
  /** Where this skill came from. Project overrides user. */
  source: SkillSource;
  /** Stage 35: owning plugin id (`name@marketplace`) when source is "plugin". */
  pluginId?: string;
  /** Stage 35: owning plugin root directory, for provenance / reload / unload. */
  pluginRoot?: string;
  /** Parsed + normalized frontmatter. */
  frontmatter: SkillFrontmatter;
  /** Stable id `source:group:name` (or pluginId:group:name). Unique across variants. */
  skillId?: string;
  /** Other short names / ids that resolve to this same body. */
  aliases?: string[];
  /** Other skillIds that share this short name but have a different body. */
  variants?: string[];
  /** SHA-256 prefix of the normalized body; used for alias collapsing. */
  contentHash?: string;
  /** Distilled routing card used by listing and retrieval. */
  routingCard?: SkillRoutingCard;
}

