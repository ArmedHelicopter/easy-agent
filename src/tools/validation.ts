/**
 * Tool input validation helper using Zod.
 *
 * Provides structured runtime validation for tool call inputs from LLMs,
 * returning formatted errors rather than throwing unhandled runtime exceptions.
 */

import { z } from "zod";
import type { ToolResult } from "./Tool.js";

export function parseToolInput<T>(
  schema: z.ZodType<T>,
  rawInput: unknown,
): { ok: true; data: T } | { ok: false; result: ToolResult } {
  const parseResult = schema.safeParse(rawInput);
  if (!parseResult.success) {
    const errorMessages = parseResult.error.issues.map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "input";
      if (
        issue.code === "invalid_type" &&
        (issue as unknown as { received?: string }).received === "undefined"
      ) {
        return `'${path}' is required`;
      }
      return `${path}: ${issue.message}`;
    });
    return {
      ok: false,
      result: {
        content: `Error: Tool parameter validation failed:\n${errorMessages.map((m) => `  - ${m}`).join("\n")}`,
        isError: true,
      },
    };
  }
  return { ok: true, data: parseResult.data };
}
