/**
 * Safe JSON config-file reader utility, isolated from config/settings modules
 * to prevent circular dependency cycles.
 */

import * as fs from "node:fs/promises";

export interface SettingsFileResult<T = unknown> {
  /** Parsed JSON object, or null if missing / unreadable / invalid. */
  raw: T | null;
  /** Human-readable error if the file existed but couldn't be parsed. */
  parseError?: string;
}

/**
 * Read and JSON-parse a settings file. Never throws — the caller decides
 * how to surface failures (log a warning, fall back to defaults, etc.).
 *
 * @param filePath Absolute path to the settings file.
 */
export async function readJsonSettingsFile<T = unknown>(
  filePath: string,
): Promise<SettingsFileResult<T>> {
  let text: string;
  try {
    text = await fs.readFile(filePath, "utf-8");
  } catch (error: unknown) {
    const err = error as NodeJS.ErrnoException;
    if (err?.code === "ENOENT") return { raw: null };
    return {
      raw: null,
      parseError: `Failed to read ${filePath}: ${(error as Error).message}`,
    };
  }

  try {
    const parsed = JSON.parse(text) as T;
    return { raw: parsed };
  } catch (error: unknown) {
    if (error instanceof SyntaxError) {
      return {
        raw: null,
        parseError: `Invalid JSON in ${filePath}: ${error.message}`,
      };
    }
    return {
      raw: null,
      parseError: `Failed to parse ${filePath}: ${(error as Error).message}`,
    };
  }
}
