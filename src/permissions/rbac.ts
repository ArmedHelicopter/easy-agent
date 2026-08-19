/**
 * Granular Role-Based Access Control (RBAC) Governance Engine.
 *
 * Implements standard built-in role tiers:
 *   - auditor: Read-only compliance & inspection. 0 write operations allowed.
 *   - developer: Standard software development. Workspace writes & dev commands permitted; system files blocked.
 *   - operator: Administrative & infrastructure operations. Broad tool & command access.
 *
 * Also provides custom role loading, path & command wildcard validation,
 * and integration with session & settings permissions.
 */

import * as os from "node:os";
import * as path from "node:path";
import { isReadOnlyCommand } from "../tools/bashParser.js";
import { splitCommand } from "../sandbox/splitCommand.js";
import type { PermissionSettings, RbacRole, RbacValidationResult, RolePolicy } from "./types.js";

export type { PermissionSettings, RbacRole, RbacValidationResult, RolePolicy };

/**
 * Built-in RBAC Role Policies conforming to PROJECT.md § Interface Contracts.
 */
export const RBAC_POLICIES: Record<"auditor" | "developer" | "operator", RolePolicy> = {
  auditor: {
    role: "auditor",
    name: "Security Auditor",
    description:
      "Read-only inspection and auditing. Cannot modify workspace or execute write/elevated commands.",
    allowedTools: new Set([
      "Read",
      "FileRead",
      "Grep",
      "Glob",
      "WebSearch",
      "ListMcpResources",
      "ReadMcpResource",
      "TodoWrite",
      "TaskGet",
      "TaskList",
    ]),
    deniedTools: new Set([
      "Write",
      "Edit",
      "MultiEdit",
      "FileWrite",
      "FileEdit",
      "TeamCreate",
      "TeamDelete",
      "Agent",
    ]),
    allowedPaths: ["*"],
    deniedPaths: [],
    allowedCommandPrefixes: [],
    deniedCommands: ["*"],
    canElevate: false,
  },
  developer: {
    role: "developer",
    name: "Software Developer",
    description:
      "Standard developer role. Permits workspace modifications, build/test commands, and safe tools.",
    allowedTools: new Set([
      "Read",
      "Write",
      "Edit",
      "MultiEdit",
      "FileRead",
      "FileWrite",
      "FileEdit",
      "Grep",
      "Glob",
      "Bash",
      "PowerShell",
      "Skill",
      "SkillSearch",
      "TaskCreate",
      "TaskGet",
      "TaskList",
      "TaskUpdate",
      "SendMessage",
      "WebSearch",
      "WebFetch",
      "AskUserQuestion",
      "EnterPlanMode",
      "ExitPlanMode",
      "TodoWrite",
      "ListMcpResources",
      "ReadMcpResource",
      "CallMcpTool",
      "Agent",
      "TeamCreate",
      "mcp__*",
      "Probe*",
    ]),
    deniedTools: new Set(["TeamDelete"]),
    allowedPaths: ["./**", "src/**", "tests/**", "package.json", "*"],
    deniedPaths: [
      "/etc/**",
      "/usr/**",
      "/private/etc/**",
      "C:\\Windows/**",
      "C:\\Program Files/**",
      "~/.ssh/**",
      "~/.aws/**",
      ".easy-agent/settings.json",
      ".easy-agent/skills/**",
      "AGENT.md",
    ],
    allowedCommandPrefixes: [
      "git",
      "npm",
      "node",
      "npx",
      "cargo",
      "pytest",
      "python",
      "python3",
      "tsc",
      "ls",
      "cat",
      "echo",
      "head",
      "tail",
      "mkdir",
      "cp",
      "mv",
      "touch",
      "pnpm",
      "yarn",
      "pip",
      "uv",
      "deno",
      "bun",
      "dotnet",
      "go",
      "make",
      "find",
      "fd",
      "rg",
      "grep",
      "diff",
      "vina",
      "vina.exe",
      "obabel",
      "fpocket",
    ],
    deniedCommands: [
      "rm -rf /",
      "rm -rf /*",
      "mkfs",
      "dd if=",
      "sudo rm",
      ":(){ :|:& };:",
      "format C:",
    ],
    canElevate: true,
  },
  operator: {
    role: "operator",
    name: "DevOps Operator",
    description:
      "Administrative operations role. Broad permissions for deployments, system commands, and teams.",
    allowedTools: new Set([
      "Read",
      "Write",
      "Edit",
      "MultiEdit",
      "FileRead",
      "FileWrite",
      "FileEdit",
      "Grep",
      "Glob",
      "Bash",
      "PowerShell",
      "Skill",
      "SkillSearch",
      "TaskCreate",
      "TaskGet",
      "TaskList",
      "TaskUpdate",
      "SendMessage",
      "TeamCreate",
      "TeamDelete",
      "WebSearch",
      "WebFetch",
      "AskUserQuestion",
      "EnterPlanMode",
      "ExitPlanMode",
      "TodoWrite",
      "ListMcpResources",
      "ReadMcpResource",
      "CallMcpTool",
      "Agent",
    ]),
    allowedPaths: ["*"],
    allowedCommandPrefixes: ["*"],
    canElevate: true,
  },
};

/**
 * Normalizes tool name set or array for comparison.
 */
function setHasTool(tools: Set<string> | string[] | undefined, toolName: string): boolean {
  if (!tools) return false;
  if (tools instanceof Set) {
    if (tools.has("*") || tools.has(toolName)) return true;
    for (const item of tools) {
      if (item.endsWith("*") && toolName.startsWith(item.slice(0, -1))) return true;
      if (item.toLowerCase() === toolName.toLowerCase()) return true;
    }
    return false;
  }
  if (Array.isArray(tools)) {
    if (tools.includes("*") || tools.includes(toolName)) return true;
    for (const item of tools) {
      if (item.endsWith("*") && toolName.startsWith(item.slice(0, -1))) return true;
      if (item.toLowerCase() === toolName.toLowerCase()) return true;
    }
    return false;
  }
  return false;
}

/**
 * Checks if a string pattern matches a given path or command.
 */
function matchWildcardPattern(pattern: string, target: string): boolean {
  if (pattern === "*" || pattern === "**" || pattern === "./**") return true;
  const normalizedTarget = target.replace(/\\/g, "/").toLowerCase();
  let normalizedPattern = pattern.replace(/\\/g, "/").toLowerCase();
  if (normalizedPattern.startsWith("./")) {
    normalizedPattern = normalizedPattern.slice(2);
  }

  if (normalizedPattern.endsWith("/**")) {
    const prefix = normalizedPattern.slice(0, -3);
    return normalizedTarget === prefix || normalizedTarget.startsWith(`${prefix}/`);
  }
  if (normalizedPattern.endsWith("/*")) {
    const prefix = normalizedPattern.slice(0, -2);
    return normalizedTarget === prefix || normalizedTarget.startsWith(`${prefix}/`);
  }
  if (normalizedPattern.includes("*")) {
    const regexStr = normalizedPattern
      .split("*")
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*");
    return new RegExp(`^${regexStr}$`, "i").test(normalizedTarget);
  }
  return (
    normalizedTarget === normalizedPattern ||
    normalizedTarget.startsWith(`${normalizedPattern}/`) ||
    normalizedTarget.startsWith(`${normalizedPattern} `)
  );
}

/**
 * Resolve a RolePolicy for a given role name, incorporating any custom roles.
 */
export function getRolePolicy(
  role: RbacRole,
  customRoles?: Record<string, Partial<RolePolicy> | RolePolicy>,
): RolePolicy {
  if (customRoles && customRoles[role]) {
    const custom = customRoles[role]!;
    const base = (RBAC_POLICIES as Record<string, RolePolicy>)[role] || RBAC_POLICIES.developer;
    return {
      role,
      name: custom.name || base.name || role,
      description: custom.description || base.description,
      allowedTools: custom.allowedTools ? custom.allowedTools : base.allowedTools,
      deniedTools: custom.deniedTools ? custom.deniedTools : base.deniedTools,
      allowedPaths: custom.allowedPaths ? custom.allowedPaths : base.allowedPaths,
      deniedPaths: custom.deniedPaths ? custom.deniedPaths : base.deniedPaths,
      allowedCommandPrefixes: custom.allowedCommandPrefixes
        ? custom.allowedCommandPrefixes
        : base.allowedCommandPrefixes,
      deniedCommands: custom.deniedCommands ? custom.deniedCommands : base.deniedCommands,
      canElevate: typeof custom.canElevate === "boolean" ? custom.canElevate : base.canElevate,
    };
  }

  if (role in RBAC_POLICIES) {
    return RBAC_POLICIES[role as keyof typeof RBAC_POLICIES];
  }

  // Default to developer policy for unknown roles
  return {
    ...RBAC_POLICIES.developer,
    role,
  };
}

/**
 * Resolves active role policy from settings.
 */
export function resolveRolePolicy(settings?: PermissionSettings): RolePolicy {
  const roleName = settings?.role || "developer";
  return getRolePolicy(roleName, settings?.customRoles);
}

/**
 * Validates if a tool is permitted by the role policy.
 */
export function validateRbacTool(policy: RolePolicy, tool: string): RbacValidationResult {
  if (setHasTool(policy.deniedTools, tool)) {
    return {
      allowed: false,
      reason: `RBAC Role '${policy.role}' is explicitly denied from executing tool '${tool}'.`,
      hardDeny: policy.canElevate === false,
    };
  }

  if (!setHasTool(policy.allowedTools, tool)) {
    return {
      allowed: false,
      reason: `RBAC Role '${policy.role}' is not permitted to execute tool '${tool}'.`,
      hardDeny: policy.canElevate === false,
    };
  }

  return { allowed: true };
}

function isStrictlyInside(target: string, parentDir: string): boolean {
  const normTarget = path.resolve(target).replace(/\\/g, "/").toLowerCase();
  const normParent = path.resolve(parentDir).replace(/\\/g, "/").toLowerCase();
  if (normTarget === normParent) return true;
  const withSlash = normParent.endsWith("/") ? normParent : `${normParent}/`;
  return normTarget.startsWith(withSlash);
}

/**
 * Validates filesystem path access under the active role.
 */
export function validateRbacPath(
  policy: RolePolicy,
  targetPath: string,
  isWrite: boolean,
  cwd?: string,
): RbacValidationResult {
  if (!targetPath) return { allowed: true };

  const effectiveCwd = cwd || process.cwd();
  const normalized = targetPath.replace(/\\/g, "/").trim();
  const lower = normalized.toLowerCase();

  // Auditor role forbids ALL write operations
  if (policy.role === "auditor" && isWrite) {
    return {
      allowed: false,
      reason: `RBAC Role 'auditor' is strictly read-only and cannot write to path: '${targetPath}'.`,
      hardDeny: true,
    };
  }

  // Developer role prevents writing outside the project workspace
  if (policy.role === "developer" && isWrite) {
    const isTraversal =
      normalized.includes("../") ||
      normalized.startsWith("..") ||
      normalized === ".." ||
      lower.includes("/etc/") ||
      lower.startsWith("/etc") ||
      lower.startsWith("etc/") ||
      lower.includes("/windows/") ||
      lower.startsWith("c:/windows") ||
      lower.startsWith("windows/") ||
      lower.includes("~/.ssh") ||
      lower.includes(".ssh/") ||
      lower.includes("~/.aws");

    if (isTraversal) {
      return {
        allowed: false,
        reason: `RBAC Role '${policy.role}' cannot write outside project workspace: '${targetPath}'.`,
        hardDeny: policy.canElevate === false,
      };
    }

    if (path.isAbsolute(targetPath)) {
      const isInsideCwd = isStrictlyInside(targetPath, effectiveCwd);
      const isInsideTmp = isStrictlyInside(targetPath, os.tmpdir());

      if (!isInsideCwd && !isInsideTmp) {
        return {
          allowed: false,
          reason: `RBAC Role '${policy.role}' cannot write outside project workspace: '${targetPath}'.`,
          hardDeny: policy.canElevate === false,
        };
      }
    }
  }

  // Check explicit deniedPaths
  if (policy.deniedPaths && policy.deniedPaths.length > 0) {
    for (const denied of policy.deniedPaths) {
      if (matchWildcardPattern(denied, normalized)) {
        return {
          allowed: false,
          reason: `RBAC Role '${policy.role}' cannot access denied path: '${targetPath}'.`,
          hardDeny: policy.canElevate === false,
        };
      }
    }
  }

  // Check allowedPaths if specified and not universal
  if (policy.allowedPaths && policy.allowedPaths.length > 0 && !policy.allowedPaths.includes("*")) {
    const rel = path
      .relative(effectiveCwd, path.resolve(effectiveCwd, targetPath))
      .replace(/\\/g, "/");
    const matched = policy.allowedPaths.some(
      (allowed) =>
        matchWildcardPattern(allowed, normalized) ||
        matchWildcardPattern(allowed, rel) ||
        matchWildcardPattern(allowed, `./${rel}`),
    );
    if (!matched) {
      return {
        allowed: false,
        reason: `RBAC Role '${policy.role}' path '${targetPath}' does not match allowed paths.`,
        hardDeny: policy.canElevate === false,
      };
    }
  }

  return { allowed: true };
}

/**
 * Recursively splits and extracts all executable subcommands from a shell command string,
 * accounting for chain operators (&&, ||, ;, |, &), newlines, subshells, and command substitutions.
 */
export function extractAllSubcommands(command: string): string[] {
  const trimmed = command.trim();
  if (!trimmed) return [];

  // Split by newlines first
  const lines = trimmed.split(/[\r\n]+/);
  const allSubcommands: string[] = [];

  for (const line of lines) {
    const lTrimmed = line.trim();
    if (!lTrimmed) continue;

    let segments: string[];
    try {
      segments = splitCommand(lTrimmed);
    } catch {
      segments = [lTrimmed];
    }
    if (segments.length === 0) segments = [lTrimmed];

    for (const seg of segments) {
      const s = seg.trim();
      if (!s) continue;
      allSubcommands.push(s);

      // Extract command substitutions $(cmd) or `cmd`
      const dollarMatches = s.matchAll(/\$\(([^)]+)\)/g);
      for (const m of dollarMatches) {
        if (m[1]?.trim()) {
          allSubcommands.push(...extractAllSubcommands(m[1]));
        }
      }

      const backtickMatches = s.matchAll(/`([^`]+)`/g);
      for (const m of backtickMatches) {
        if (m[1]?.trim()) {
          allSubcommands.push(...extractAllSubcommands(m[1]));
        }
      }
    }
  }

  return allSubcommands;
}

/** Match `vina`, `vina.exe`, or an absolute path ending in those names. */
function commandTokenMatchesPrefix(token: string, prefix: string): boolean {
  if (!token || !prefix) return false;
  const cleaned = token.replace(/^["']+|["']+$/g, "");
  if (cleaned === prefix || cleaned.startsWith(`${prefix} `)) return true;
  const base = path.basename(cleaned).toLowerCase();
  const p = prefix.toLowerCase();
  return base === p || base === `${p}.exe`;
}

/**
 * Validates shell command execution under the active role.
 */
export function validateRbacCommand(policy: RolePolicy, command: string): RbacValidationResult {
  const trimmed = command.trim();
  if (!trimmed) return { allowed: true };

  const subcommands = extractAllSubcommands(trimmed);
  if (subcommands.length === 0) {
    return { allowed: true };
  }

  // Auditor role permits only read-only shell commands across all subcommands
  if (policy.role === "auditor") {
    for (const sub of subcommands) {
      if (!isReadOnlyCommand(sub)) {
        return {
          allowed: false,
          reason: `RBAC Role 'auditor' is strictly read-only and cannot execute command: '${sub}'.`,
          hardDeny: true,
        };
      }
    }
    if (!isReadOnlyCommand(trimmed)) {
      return {
        allowed: false,
        reason: `RBAC Role 'auditor' is strictly read-only and cannot execute command: '${trimmed}'.`,
        hardDeny: true,
      };
    }
    return { allowed: true };
  }

  // Check deniedCommands across full command string and every subcommand
  if (policy.deniedCommands && policy.deniedCommands.length > 0) {
    for (const denied of policy.deniedCommands) {
      if (denied === "*") {
        return {
          allowed: false,
          reason: `RBAC Role '${policy.role}' denies all shell commands.`,
          hardDeny: policy.canElevate === false,
        };
      }

      // Check full command string
      if (
        matchWildcardPattern(denied, trimmed) ||
        trimmed.startsWith(denied) ||
        trimmed === denied
      ) {
        return {
          allowed: false,
          reason: `RBAC Role '${policy.role}' is prohibited from executing command: '${trimmed}'.`,
          hardDeny: policy.canElevate === false,
        };
      }

      // Check every subcommand
      for (const sub of subcommands) {
        if (matchWildcardPattern(denied, sub) || sub.startsWith(denied) || sub === denied) {
          return {
            allowed: false,
            reason: `RBAC Role '${policy.role}' is prohibited from executing command: '${sub}'.`,
            hardDeny: policy.canElevate === false,
          };
        }
      }
    }
  }

  // Check allowedCommandPrefixes across EVERY subcommand
  if (
    policy.allowedCommandPrefixes &&
    policy.allowedCommandPrefixes.length > 0 &&
    !policy.allowedCommandPrefixes.includes("*")
  ) {
    for (const sub of subcommands) {
      const subFirstToken = sub.split(/\s+/)[0] || "";
      const isAllowed = policy.allowedCommandPrefixes.some((prefix) =>
        commandTokenMatchesPrefix(subFirstToken, prefix),
      );

      if (!isAllowed) {
        return {
          allowed: false,
          reason: `RBAC Role '${policy.role}' cannot execute command starting with '${subFirstToken}'.`,
          hardDeny: policy.canElevate === false,
        };
      }
    }
  }

  return { allowed: true };
}

/**
 * Unified RBAC action validator conforming to PROJECT.md § Interface Contracts:
 * `validateRbacAction(policy: RolePolicy, tool: string, input: unknown, cwd?: string): { allowed: boolean; reason?: string }`
 */
export function validateRbacAction(
  policy: RolePolicy,
  tool: string,
  input: unknown,
  cwd?: string,
): { allowed: boolean; reason?: string } {
  // 1. Tool check
  const toolCheck = validateRbacTool(policy, tool);
  if (!toolCheck.allowed) {
    return { allowed: false, reason: toolCheck.reason };
  }

  const rawInput = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;

  // 2. Filesystem write/edit checks
  const isWriteTool =
    tool === "Write" ||
    tool === "Edit" ||
    tool === "MultiEdit" ||
    tool === "FileWrite" ||
    tool === "FileEdit";

  if (isWriteTool) {
    const targetPath = String(
      rawInput.file_path || rawInput.filePath || rawInput.path || rawInput.file || "",
    );
    const pathCheck = validateRbacPath(policy, targetPath, true, cwd);
    if (!pathCheck.allowed) {
      return { allowed: false, reason: pathCheck.reason };
    }
  }

  // 3. Shell execution checks
  if (tool === "Bash" || tool === "PowerShell") {
    const cmd = String(rawInput.command || "").trim();
    const cmdCheck = validateRbacCommand(policy, cmd);
    if (!cmdCheck.allowed) {
      return { allowed: false, reason: cmdCheck.reason };
    }
  }

  return { allowed: true };
}

/**
 * Convenient helper functions for boolean querying.
 */
export function isPathAllowedByRole(
  policy: RolePolicy,
  filePath: string,
  isWrite: boolean,
  cwd?: string,
): boolean {
  return validateRbacPath(policy, filePath, isWrite, cwd).allowed;
}

export function isCommandAllowedByRole(policy: RolePolicy, command: string): boolean {
  return validateRbacCommand(policy, command).allowed;
}

/**
 * RBAC Engine class for role registration and lifecycle evaluation.
 */
export class RBACEngine {
  private customPolicies = new Map<string, RolePolicy>();

  constructor(customRoles?: Record<string, Partial<RolePolicy> | RolePolicy>) {
    if (customRoles) {
      for (const [name, policy] of Object.entries(customRoles)) {
        this.registerRole(name, policy);
      }
    }
  }

  registerRole(name: string, policy: Partial<RolePolicy> | RolePolicy): void {
    const resolved = getRolePolicy(name, { [name]: policy });
    this.customPolicies.set(name, resolved);
  }

  getPolicy(role: RbacRole): RolePolicy {
    return this.customPolicies.get(role) || getRolePolicy(role);
  }

  validate(
    role: RbacRole,
    tool: string,
    input: unknown,
    cwd?: string,
  ): { allowed: boolean; reason?: string } {
    const policy = this.getPolicy(role);
    return validateRbacAction(policy, tool, input, cwd);
  }
}
