import { spawn } from "node:child_process";
import { z } from "zod";
import type { Tool, ToolContext, ToolResult } from "./Tool.js";
import { readMergedEnv } from "../utils/settings.js";
import { killProcessTree } from "../utils/processTree.js";
import { parseToolInput } from "./validation.js";
import {
  buildSandboxProfile,
  getPlatformSandboxDriver,
  loadSandboxSettings,
  shouldUseSandbox,
  type ResolvedSandboxSettings,
} from "../sandbox/index.js";

/**
 * PowerShell — execute a PowerShell command on Windows.
 *
 * Reference: claude-code-source-code/src/tools/PowerShellTool/. It mirrors
 * Bash but for the Windows shell. This tool registers ONLY on Windows
 * (isEnabled gates on process.platform), so non-Windows tool lists never see
 * it.
 */
export const PowerShellInputSchema = z.object({
  command: z.string().min(1, "command is required"),
  timeout: z.number().int().positive().optional(),
  dangerouslyDisableSandbox: z.boolean().optional(),
});
export type PowerShellInput = z.infer<typeof PowerShellInputSchema>;

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_OUTPUT_CHARS = 30_000;

function truncateOutput(value: string): string {
  if (value.length <= MAX_OUTPUT_CHARS) return value;
  return `${value.slice(0, MAX_OUTPUT_CHARS)}\n...[truncated ${value.length - MAX_OUTPUT_CHARS} chars]`;
}

function resolveExecutable(): string {
  // pwsh (PowerShell 7+) if explicitly requested; default to Windows PowerShell.
  return process.env.EASY_AGENT_POWERSHELL || "powershell.exe";
}

const SAFE_PS_COMMANDS = new Set([
  "get-childitem", "gci", "dir", "ls",
  "get-content", "gc", "cat", "type",
  "get-location", "gl", "pwd",
  "get-command", "gcm",
  "get-item", "gi",
  "get-itemproperty", "gp",
  "select-string", "sls",
  "measure-object", "measure",
  "get-process", "gps", "ps",
  "get-service", "gsv",
  "get-date",
  "get-help", "help", "man",
  "out-string",
  "format-table", "ft",
  "format-list", "fl",
  "format-wide", "fw",
  "select-object", "select",
  "where-object", "where", "?",
  "sort-object", "sort",
  "group-object", "group",
  "compare-object", "diff",
]);

const DANGEROUS_PS_PATTERNS = [
  /[;\r\n`]/,
  /\$\(/,
  /@\(/,
  />/,
  /\b(?:invoke-expression|iex|start-process|saps|invoke-command|icm|new-item|ni|set-content|sc|add-content|ac|remove-item|rm|del|ri|clear-content|clc|out-file|set-itemproperty|sp|rename-item|ren|rni|copy-item|cp|cpi|move-item|mv|mi|stop-process|kill|spp|restart-service|stop-service|new-service|set-service)\b/i,
];

export function isReadOnlyPowerShellCommand(command: string): boolean {
  if (typeof command !== "string") return false;
  const trimmed = command.trim();
  if (!trimmed) return false;

  for (const pattern of DANGEROUS_PS_PATTERNS) {
    if (pattern.test(trimmed)) return false;
  }

  // Pipeline validation
  const stages = trimmed.split("|").map((s) => s.trim());
  if (stages.length === 0 || stages.some((s) => !s)) return false;

  for (const stage of stages) {
    const firstWord = (stage.split(/\s+/)[0] || "").toLowerCase().replace(/^\.\\/, "");
    if (!SAFE_PS_COMMANDS.has(firstWord)) {
      return false;
    }
  }

  return true;
}

export const powerShellTool: Tool = {
  name: "PowerShell",
  description:
    "Execute a PowerShell command on Windows and return stdout/stderr. Use this instead of Bash on Windows. Sandboxed when sandbox.enabled is on.",
  inputSchema: {
    type: "object" as const,
    properties: {
      command: { type: "string", description: "PowerShell command to execute" },
      timeout: { type: "number", description: "Timeout in milliseconds (default 120000)" },
    },
    required: ["command"],
  },
  async call(rawInput: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
    const parsed = parseToolInput(PowerShellInputSchema, rawInput);
    if (!parsed.ok) return parsed.result;
    const input = parsed.data;
    const timeoutMs = typeof input.timeout === "number" ? input.timeout : DEFAULT_TIMEOUT_MS;

    let sandboxSettings: ResolvedSandboxSettings | null = null;
    try {
      sandboxSettings = await loadSandboxSettings(context.cwd);
    } catch {
      sandboxSettings = null;
    }
    const willSandbox = sandboxSettings
      ? shouldUseSandbox(
          {
            command: input.command,
            dangerouslyDisableSandbox: input.dangerouslyDisableSandbox,
          },
          sandboxSettings,
        )
      : false;

    if (willSandbox && sandboxSettings) {
      const { loadPermissionSettings } = await import("../permissions/permissions.js");
      const permissionSettings = await loadPermissionSettings(context.cwd);
      const profile = buildSandboxProfile({
        cwd: context.cwd,
        settings: sandboxSettings,
        permissions: { allow: permissionSettings.allow, deny: permissionSettings.deny },
      });
      const driver = getPlatformSandboxDriver();
      if (!driver.execute) {
        throw new Error(`Sandbox driver '${driver.name}' does not support execute()`);
      }
      const exec = await driver.execute(input.command, profile, {
        cwd: context.cwd,
        timeout: timeoutMs,
        signal: context.abortSignal,
      });
      const output = [
        `Command: ${input.command}`,
        `Read-only: ${isReadOnlyPowerShellCommand(input.command)}`,
        `Sandboxed: true`,
        `Exit code: ${exec.exitCode ?? -1}`,
        exec.stdout ? `\nSTDOUT:\n${truncateOutput(exec.stdout)}` : "",
        exec.stderr ? `\nSTDERR:\n${truncateOutput(exec.stderr)}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      return { content: output, isError: (exec.exitCode ?? 1) !== 0 };
    }

    let settingsEnv: Record<string, string> = {};
    try {
      settingsEnv = await readMergedEnv(context.cwd);
    } catch {
      settingsEnv = {};
    }

    const exe = resolveExecutable();
    return await new Promise<ToolResult>((resolve) => {
      const child = spawn(exe, ["-NoProfile", "-NonInteractive", "-Command", input.command], {
        cwd: context.cwd,
        env: { ...process.env, ...settingsEnv },
      });

      let stdout = "";
      let stderr = "";
      let settled = false;
      const finish = (result: ToolResult) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };

      const terminateChildTree = () => {
        if (child.pid) {
          killProcessTree(child.pid).catch(() => {});
        } else {
          try {
            child.kill();
          } catch {}
        }
      };

      const timeoutId = setTimeout(() => {
        terminateChildTree();
        finish({ content: `Command timed out after ${timeoutMs}ms`, isError: true });
      }, timeoutMs);

      const onAbort = () => {
        terminateChildTree();
        clearTimeout(timeoutId);
        finish({ content: "Command aborted", isError: true });
      };
      context.abortSignal?.addEventListener("abort", onAbort, { once: true });

      child.stdout.on("data", (c: Buffer | string) => {
        stdout += c.toString();
      });
      child.stderr.on("data", (c: Buffer | string) => {
        stderr += c.toString();
      });
      child.on("error", (error) => {
        clearTimeout(timeoutId);
        finish({ content: `Failed to start PowerShell: ${error.message}`, isError: true });
      });
      child.on("close", (code) => {
        clearTimeout(timeoutId);
        context.abortSignal?.removeEventListener("abort", onAbort);
        const output = [
          `Command: ${input.command}`,
          `Read-only: ${isReadOnlyPowerShellCommand(input.command)}`,
          `Exit code: ${code ?? -1}`,
          stdout ? `\nSTDOUT:\n${truncateOutput(stdout)}` : "",
          stderr ? `\nSTDERR:\n${truncateOutput(stderr)}` : "",
        ]
          .filter(Boolean)
          .join("\n");
        finish({ content: output, isError: (code ?? 1) !== 0 });
      });
    });
  },
  isReadOnly(): boolean {
    return false;
  },
  isEnabled(): boolean {
    return process.platform === "win32";
  },
};

