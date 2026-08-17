import * as fs from "node:fs/promises";
import * as path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import type { Tool, ToolContext, ToolResult } from "./Tool.js";
import { resolveWorkspacePath } from "./pathUtils.js";
import { readMergedBooleanSetting } from "../utils/settings.js";
import { parseToolInput } from "./validation.js";

const execFileAsync = promisify(execFile);

export const GlobInputSchema = z.object({
  pattern: z.string().min(1, "pattern is required"),
  path: z.string().optional(),
});
export type GlobInput = z.infer<typeof GlobInputSchema>;

async function hasCommand(command: string): Promise<boolean> {
  const checker = process.platform === "win32" ? "where" : "which";
  try {
    await execFileAsync(checker, [command]);
    return true;
  } catch {
    return false;
  }
}

function globToRegex(glob: string): RegExp {
  let normalized = glob.replace(/\\/g, "/");
  if (normalized.startsWith("./")) normalized = normalized.slice(2);
  const regexStr = normalized
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, ".*")
    .replace(/(?<!\.)\*/g, "[^/]*")
    .replace(/\?/g, ".");
  return new RegExp(`(?:^|/)${regexStr}$`, "i");
}

async function walkDirForGlob(dir: string, respectGitignore: boolean): Promise<string[]> {
  const results: string[] = [];
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === ".git" || entry.name === "node_modules") {
        if (respectGitignore) continue;
      }
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        results.push(...(await walkDirForGlob(fullPath, respectGitignore)));
      } else if (entry.isFile()) {
        results.push(fullPath);
      }
    }
  } catch {
    // Ignore unreadable
  }
  return results;
}

async function inProcessGlob(
  basePath: string,
  pattern: string,
  respectGitignore: boolean,
): Promise<string[]> {
  const allFiles = await walkDirForGlob(basePath, respectGitignore);
  const patternRe = globToRegex(pattern);
  const matched: string[] = [];

  for (const file of allFiles) {
    const rel = path.relative(basePath, file).replace(/\\/g, "/");
    if (patternRe.test(rel) || patternRe.test(file.replace(/\\/g, "/"))) {
      matched.push(rel || file);
    }
  }
  return matched;
}

export const globTool: Tool = {
  name: "Glob",
  description: "Find files by glob pattern. Prefer this over Bash for file discovery.",
  inputSchema: {
    type: "object" as const,
    properties: {
      pattern: { type: "string", description: "Glob pattern to match, e.g. **/*.ts" },
      path: { type: "string", description: "Base directory to search from" },
    },
    required: ["pattern"],
  },
  async call(rawInput: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
    const parsed = parseToolInput(GlobInputSchema, rawInput);
    if (!parsed.ok) return parsed.result;
    const input = parsed.data;

    let basePath: string;
    try {
      basePath = resolveWorkspacePath(input.path ?? ".", context.cwd);
    } catch (error: unknown) {
      return {
        content: error instanceof Error ? `Error: ${error.message}` : `Error: ${String(error)}`,
        isError: true,
      };
    }

    // respectGitignore (default true): when explicitly false, surface files
    // that .gitignore would otherwise hide by passing rg's --no-ignore.
    const respectGitignore =
      (await readMergedBooleanSetting(context.cwd, "respectGitignore").catch(() => undefined)) !==
      false;

    try {
      if (await hasCommand("rg")) {
        const rgArgs = ["--files", "--hidden", "-g", input.pattern];
        if (!respectGitignore) rgArgs.push("--no-ignore");
        const { stdout } = await execFileAsync("rg", rgArgs, {
          cwd: basePath,
          maxBuffer: 1024 * 1024,
        });
        const output = stdout.trim();
        return {
          content: output
            ? `Matched files under ${basePath}:\n${output}`
            : `No files matched ${input.pattern}`,
        };
      }

      const inProcessMatches = await inProcessGlob(basePath, input.pattern, respectGitignore);
      const output = inProcessMatches.join("\n").trim();
      return {
        content: output
          ? `Matched files under ${basePath}:\n${output}`
          : `No files matched ${input.pattern}`,
      };
    } catch (error: unknown) {
      return {
        content: `Error running glob search: ${error instanceof Error ? error.message : String(error)}`,
        isError: true,
      };
    }
  },
  isReadOnly(): boolean {
    return true;
  },
  isEnabled(): boolean {
    return true;
  },
  isConcurrencySafe(): boolean {
    // Pure directory walk via fast-glob; no shared state.
    return true;
  },
};
