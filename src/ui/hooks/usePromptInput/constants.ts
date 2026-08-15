/**
 * constants.ts — static data + small pure helpers for the prompt-input palette,
 * extracted from usePromptInput. No React state here; the sub-hooks import
 * these to build their suggestion lists.
 */

import type { CommandSuggestion } from "../../types.js";
import type { PermissionMode } from "../../../permissions/permissions.js";
import type { TaskMode } from "../../../state/taskModeStore.js";

export const BUILTIN_COMMANDS: CommandSuggestion[] = [
  { name: "/help", description: "Show available commands" },
  { name: "/clear", description: "Clear conversation history" },
  {
    name: "/config",
    description: "Inspect or change settings (list/get/set, --user/--project/--local)",
  },
  { name: "/cost", description: "Show session token usage" },
  { name: "/model", description: "Inspect current model or override it for this session" },
  { name: "/mode", description: "Inspect or switch permission mode (default/plan/auto)" },
  { name: "/think", description: "Control extended thinking (on/off/<budget>)" },
  { name: "/effort", description: "Set reasoning effort (low/medium/high/max, Anthropic)" },
  {
    name: "/tasks",
    description: "Switch task tracking system (task=persistent V2, todo=session V1)",
  },
  { name: "/mcp", description: "Inspect / reconnect MCP servers" },
  {
    name: "/plugin",
    description: "Manage plugins & marketplaces (install/enable/disable/marketplace ...)",
  },
  { name: "/reload-plugins", description: "Atomically reload plugins and extension registries" },
  { name: "/skills", description: "List loaded skills or reload extensions (/skills reload)" },
  { name: "/agents", description: "List built-in + custom sub-agent definitions" },
  { name: "/hooks", description: "Show configured lifecycle hooks (user + project scope)" },
  {
    name: "/output-style",
    description: "Inspect or switch the answer style (default/Explanatory/Learning)",
  },
  { name: "/history", description: "Show saved sessions for this project" },
  { name: "/compact", description: "Compact the conversation context" },
  { name: "/rewind", description: "Restore files to a previous turn (alias: /checkpoint)" },
  { name: "/status", description: "Show a snapshot of the current session config" },
  { name: "/context", description: "Visualize context window usage by category" },
  { name: "/doctor", description: "Run an environment health check" },
  { name: "/copy", description: "Copy an assistant reply to the clipboard (/copy [n])" },
  { name: "/export", description: "Export the conversation to a Markdown file (/export [file])" },
  { name: "/resume", description: "List and switch to a saved session (/resume [n|id])" },
  { name: "/diff", description: "Show uncommitted git changes + recent agent edits (/diff [n])" },
  { name: "/init", description: "Analyze the repo and draft an AGENT.md (runs a model turn)" },
  {
    name: "/permissions",
    description: "List/add/remove allow & deny rules by layer (alias: /allowed-tools)",
  },
  {
    name: "/memory",
    description: "List AGENT.md + project memory files; edit one in $EDITOR (/memory edit <n>)",
  },
  { name: "/exit", description: "Exit the session" },
];

export const MODE_OPTIONS: { mode: PermissionMode; description: string }[] = [
  { mode: "default", description: "Confirm destructive operations" },
  { mode: "plan", description: "Read-only exploration, then plan" },
  { mode: "auto", description: "AI classifier auto-approves safe operations" },
];

export const TASK_MODE_OPTIONS: { mode: TaskMode; description: string }[] = [
  { mode: "task", description: "Persistent task graph (Task V2) — default" },
  { mode: "todo", description: "Session-memory todo list (TodoWrite V1)" },
];

// Stage 34: extended-thinking on/off selector (arrow-navigable like /mode).
// `/think <budget>` typed directly still works for an explicit token budget.
export const THINK_OPTIONS: { value: string; description: string }[] = [
  { value: "on", description: "Enable extended thinking (adaptive)" },
  { value: "off", description: "Disable extended thinking" },
];

// Stage 34: reasoning-effort selector (Anthropic). `auto` clears the override.
export const EFFORT_OPTIONS: { value: string; description: string }[] = [
  { value: "low", description: "Quick, minimal reasoning overhead" },
  { value: "medium", description: "Balanced reasoning" },
  { value: "high", description: "Comprehensive, deeper reasoning" },
  { value: "max", description: "Maximum reasoning (Opus 4.6 only)" },
  { value: "auto", description: "Clear the override (model default)" },
];

// Max suggestions shown at once. Must comfortably exceed the built-in count
// (currently ~14) so a bare `/` still surfaces user-defined commands +
// skills, not just the first screenful of built-ins. Anything past this is
// summarized as "+N more" so a large skill set can't flood the terminal.
export const MAX_SUGGESTIONS = 20;
export const MAX_FILE_SUGGESTIONS = 10;

// A single input chunk this big is treated as a paste and folded into a
// reference token instead of being inserted verbatim (Ink delivers bracketed
// pastes as one `input` string).
const PASTE_MIN_LINES = 12;
const PASTE_MIN_CHARS = 800;

export function isLargePaste(input: string): boolean {
  const lines = (input.match(/\n/g)?.length ?? 0) + 1;
  return lines >= PASTE_MIN_LINES || input.length >= PASTE_MIN_CHARS;
}
