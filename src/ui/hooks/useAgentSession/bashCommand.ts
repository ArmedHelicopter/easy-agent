/**
 * bashCommand.ts — the `!cmd` local shell escape hatch, extracted from
 * useAgentSession. Runs a shell command directly, bypassing the LLM. Output
 * surfaces in a system notice (capped), and the command still honors the
 * project's sandbox settings via BashTool.
 */

import type { Dispatch, SetStateAction } from "react";
import { bashTool } from "../../../tools/bashTool.js";
import { toolResultText, type ToolContext } from "../../../tools/Tool.js";
import { extractBashOutput } from "../../utils/toolCardFormat.js";
import type { SystemNotice } from "../../types.js";

export async function runBashCommand(
  command: string,
  toolContext: ToolContext,
  setSystemNotice: Dispatch<SetStateAction<SystemNotice | null>>,
): Promise<void> {
  setSystemNotice({ tone: "info", title: `! ${command}`, body: "running…" });
  try {
    const result = await bashTool.call({ command }, { ...toolContext });
    const raw = extractBashOutput(toolResultText(result.content)) || "(no output)";
    const lines = raw.split("\n");
    const MAX = 40;
    const body =
      lines.length > MAX
        ? [...lines.slice(0, MAX), `… +${lines.length - MAX} more lines`].join("\n")
        : raw;
    setSystemNotice({
      tone: result.isError ? "error" : "info",
      title: `! ${command}`,
      body,
    });
  } catch (error) {
    setSystemNotice({
      tone: "error",
      title: `! ${command}`,
      body: error instanceof Error ? error.message : String(error),
    });
  }
}
