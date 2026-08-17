/**
 * Type definitions for permissions and RBAC (Role-Based Access Control) governance.
 *
 * Core concepts:
 *   1. PermissionBehavior / PermissionMode / PermissionDecision
 *   2. PermissionRuleSet / PermissionSettings
 *   3. RbacRole: "auditor" | "developer" | "operator" | custom role string
 *   4. RolePolicy: Declarative tool, path, and command whitelists per role tier
 *   5. PermissionCheckParams / PermissionRequest / PermissionResponse
 */

import type { MessageParam } from "@anthropic-ai/sdk/resources/messages.js";
import type { Tool } from "../tools/Tool.js";

export type PermissionBehavior = "allow" | "ask" | "deny";
export type PermissionMode = "default" | "plan" | "auto";
export type PermissionDecision =
  | "allow_once"
  | "allow_always"
  | "deny"
  | "allow_clear_context"
  | "allow_accept_edits";

export interface PermissionRuleSet {
  allow: string[];
  deny: string[];
}

/**
 * Standard built-in RBAC roles plus custom role extension.
 * - auditor: Read-only inspection across workspace, 0 write permissions, only read-only commands.
 * - developer: Standard engineering role with workspace read/write, standard dev commands, restricted system paths.
 * - operator: Broad administrative & infrastructure operations role with elevated tool/system access.
 */
export type RbacRole = "auditor" | "developer" | "operator" | string;

/**
 * Declarative policy constraints enforced for an RBAC role.
 */
export interface RolePolicy {
  /** Name of the role (e.g. 'auditor', 'developer', 'operator', 'ci-runner') */
  role: RbacRole;
  /** Human-readable name or alias */
  name?: string;
  /** Description of the role tier */
  description?: string;
  /** Whitelisted tool names or wildcard patterns (e.g. Set(["Read", "Grep"]) or ["*"]) */
  allowedTools: Set<string> | string[];
  /** Explicitly denied tool names or wildcard patterns */
  deniedTools?: Set<string> | string[];
  /** Allowed path prefixes/globs for filesystem operations (e.g. ["./**", "src/**"]) */
  allowedPaths: string[];
  /** Denied path prefixes/globs for filesystem operations (e.g. ["/etc/**", "C:\\Windows/**"]) */
  deniedPaths?: string[];
  /** Allowed command prefixes/binaries (e.g. ["git", "npm", "node"] or ["*"]) */
  allowedCommandPrefixes: string[];
  /** Denied command prefixes or patterns (e.g. ["rm -rf /", "mkfs"]) */
  deniedCommands?: string[];
  /**
   * If false, role violations result in a strict hard-deny without prompting the user.
   * If true (default for developer/operator), violations may request user elevation.
   */
  canElevate?: boolean;
}

/**
 * Permission settings loaded from ~/.easy-agent/settings.json or project settings.
 */
export interface PermissionSettings extends PermissionRuleSet {
  mode: PermissionMode;
  role?: RbacRole;
  customRoles?: Record<string, Partial<RolePolicy> | RolePolicy>;
}

export interface PermissionRequest {
  toolName: string;
  input: Record<string, unknown>;
  summary: string;
  risk: string;
  ruleHint: string;
}

export interface PermissionResponse {
  behavior: PermissionBehavior;
  reason: string;
  request: PermissionRequest;
}

export interface PermissionCheckParams {
  tool: Tool;
  input: Record<string, unknown>;
  cwd: string;
  mode?: PermissionMode;
  role?: RbacRole;
  sessionRules?: PermissionRuleSet;
  settings?: PermissionSettings;
  /**
   * Conversation transcript before the proposed action.
   */
  messages?: MessageParam[];
  /**
   * Active model handle.
   */
  model?: string;
}

/**
 * Result of RBAC validation.
 */
export interface RbacValidationResult {
  allowed: boolean;
  reason?: string;
  hardDeny?: boolean;
}
