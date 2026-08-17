import * as fs from "node:fs/promises";
import * as path from "node:path";
import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { promisify } from "node:util";
import { z } from "zod";
import type { Tool, ToolContext, ToolResult } from "./Tool.js";
import { resolveWorkspacePath } from "./pathUtils.js";
import { readMergedBooleanSetting } from "../utils/settings.js";
import { parseToolInput } from "./validation.js";

const execFileAsync = promisify(execFile);

export const GrepInputSchema = z.object({
  pattern: z.string().min(1, "pattern is required"),
  path: z.string().optional(),
  include: z.string().optional(),
});
export type GrepInput = z.infer<typeof GrepInputSchema>;

async function hasCommand(command: string): Promise<boolean> {
  const checker = process.platform === "win32" ? "where" : "which";
  try {
    await execFileAsync(checker, [command]);
    return true;
  } catch {
    return false;
  }
}

async function isDirectory(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isDirectory();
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

async function walkDirForGrep(dir: string, respectGitignore: boolean): Promise<string[]> {
  const results: string[] = [];
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === ".git" || entry.name === "node_modules") {
        if (respectGitignore) continue;
      }
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        results.push(...(await walkDirForGrep(fullPath, respectGitignore)));
      } else if (entry.isFile()) {
        results.push(fullPath);
      }
    }
  } catch {
    // Ignore unreadable
  }
  return results;
}

async function inProcessGrep(
  targetPath: string,
  pattern: string,
  respectGitignore: boolean,
  include?: string,
): Promise<string> {
  const isDir = await isDirectory(targetPath);
  const files = isDir ? await walkDirForGrep(targetPath, respectGitignore) : [targetPath];
  const includeRe = include ? globToRegex(include) : undefined;
  const re = new RegExp(pattern);
  const matches: string[] = [];

  for (const file of files) {
    if (includeRe && !includeRe.test(file.replace(/\\/g, "/"))) continue;
    try {
      const content = await fs.readFile(file, "utf-8");
      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (re.test(lines[i]!)) {
          const rel = path.relative(process.cwd(), file).replace(/\\/g, "/");
          matches.push(`${rel || file}:${i + 1}:${lines[i]}`);
        }
      }
    } catch {
      // Ignore binary or unreadable files
    }
  }
  return matches.join("\n");
}

export const grepTool: Tool = {
  name: "Grep",
  description: "Search file contents by regex pattern. Prefer this over Bash for code search.",
  inputSchema: {
    type: "object" as const,
    properties: {
      pattern: { type: "string", description: "Regex pattern to search for" },
      path: { type: "string", description: "Directory or file path to search within" },
      include: { type: "string", description: "Optional glob filter, e.g. *.ts" },
    },
    required: ["pattern"],
  },
  async call(rawInput: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
    const parsed = parseToolInput(GrepInputSchema, rawInput);
    if (!parsed.ok) return parsed.result;
    const input = parsed.data;

    let targetPath: string;
    try {
      targetPath = resolveWorkspacePath(input.path ?? ".", context.cwd);
    } catch (error: unknown) {
      return {
        content: error instanceof Error ? `Error: ${error.message}` : `Error: ${String(error)}`,
        isError: true,
      };
    }

    // respectGitignore (default true): when explicitly false, search files
    // .gitignore would otherwise exclude by passing rg's --no-ignore.
    const respectGitignore =
      (await readMergedBooleanSetting(context.cwd, "respectGitignore").catch(() => undefined)) !==
      false;

    try {
      if (await hasCommand("rg")) {
        const args = ["-n", "--hidden"];
        if (!respectGitignore) args.push("--no-ignore");
        if (input.include) {
          args.push("-g", input.include);
        }
        const targetIsDirectory = await isDirectory(targetPath);
        args.push(input.pattern, targetIsDirectory ? "." : targetPath);
        const { stdout } = await execFileAsync("rg", args, {
          cwd: targetIsDirectory ? targetPath : undefined,
          maxBuffer: 1024 * 1024,
        });
        const output = stdout.trim();
        return {
          content: output ? output : `No matches found for pattern: ${input.pattern}`,
        };
      }

      if (await hasCommand("grep")) {
        const grepArgs = ["-RIn", input.pattern, targetPath];
        const { stdout } = await execFileAsync("grep", grepArgs, { maxBuffer: 1024 * 1024 });
        const output = stdout.trim();
        return {
          content: output ? output : `No matches found for pattern: ${input.pattern}`,
        };
      }

      const inProcessOutput = await inProcessGrep(
        targetPath,
        input.pattern,
        respectGitignore,
        input.include,
      );
      const output = inProcessOutput.trim();
      return {
        content: output ? output : `No matches found for pattern: ${input.pattern}`,
      };
    } catch (error: unknown) {
      if ((error as { code?: unknown })?.code === 1) {
        return { content: `No matches found for pattern: ${input.pattern}` };
      }
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("code 1")) {
        return { content: `No matches found for pattern: ${input.pattern}` };
      }
      return { content: `Error running grep search: ${message}`, isError: true };
    }
  },
  isReadOnly(): boolean {
    return true;
  },
  isEnabled(): boolean {
    return true;
  },
  isConcurrencySafe(): boolean {
    // Spawns ripgrep as a child process; no shared state. Multiple
    // concurrent searches just stack subprocesses, which the OS handles.
    return true;
  },
};
