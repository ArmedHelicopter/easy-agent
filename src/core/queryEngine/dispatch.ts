/**
 * dispatch.ts — `submitMessage` + its slash-command expansion helpers,
 * extracted from QueryEngine. Resolves a user input into either a command
 * dispatch (`/help`, `/mcp`, …), a skill/user-command expansion (two-message
 * pattern), or a plain model turn. Behavior is unchanged from the pre-split
 * implementation.
 */

import type { MessageParam } from "@anthropic-ai/sdk/resources/messages.js";
import type { LoopTerminationReason } from "../agenticLoop.js";
import { tryExpandBuiltinPromptCommand } from "../../commands/builtinPromptCommands.js";
import { pendingNotificationCount } from "../../state/notificationStore.js";
import { findSkill } from "../../services/skills/registry.js";
import type { Skill } from "../../types/types.js";
import { findUserCommand } from "../../commands/userCommands/registry.js";
import { substituteArguments } from "../../commands/userCommands/argumentSubstitution.js";
import { isBuiltinCommandName } from "../../commands/builtinCommandNames.js";
import type { UserCommand } from "../../commands/userCommands/types.js";
import { setSessionEffortLevel } from "../../utils/thinking.js";
import type { QueryEngineEvent } from "./types.js";
import type { TurnContext } from "./turnContext.js";
import { runTurn } from "./turnPipeline.js";

export async function* submitUserInput(
  ctx: TurnContext,
  input: string,
): AsyncGenerator<QueryEngineEvent, { handled: boolean; reason?: LoopTerminationReason }> {
  const trimmed = input.trim();
  // Stage 20: empty input is a valid call when there are background-
  // agent notifications waiting — the auto-trigger path in
  // useAgentSession passes "" to mean "drain whatever's in the queue
  // and run a turn". `runTurn` is already empty-text safe (it
  // skips the user-message append).
  if (!trimmed && pendingNotificationCount() === 0) {
    return { handled: false };
  }

  // Stage 26: the auto-trigger (background-agent reply) path has no
  // user-typed prompt for the UI to stamp via beginUserTurn(), so open
  // the turn here. Normal turns already had beginUserTurn() called by the
  // UI before the prompt was persisted.
  if (!trimmed) {
    ctx.beginUserTurn();
  }

  if (trimmed.startsWith("/")) {
    // Stage 33: built-in `prompt` command (`/init`). Resolved FIRST so a
    // reserved prompt command always means itself and can never be shadowed
    // by a user command or skill file. Expands into a prompt and runs a
    // normal model turn (the model analyses the repo and writes AGENT.md),
    // using the same visible-marker + hidden-body pattern as skills.
    const promptExpansion = tryExpandBuiltinPromptCommand(trimmed);
    if (promptExpansion) {
      const markerMessage: MessageParam = {
        role: "user",
        content: promptExpansion.markerContent,
      };
      ctx.setMessages([...ctx.getMessages(), markerMessage]);
      yield { type: "messages_updated", messages: [...ctx.getMessages()] };
      return yield* runTurn(ctx, promptExpansion.bodyText);
    }

    // Stage 23: user-defined slash command (`/review [args]`). Resolved
    // BEFORE skills so an explicit user command takes precedence, but we
    // skip reserved built-in names so `/help`, `/output-style`, etc. can
    // never be shadowed by a same-named file on disk. Expands into the
    // same two-message pattern as skills (visible marker + hidden body).
    const userExpansion = tryExpandUserCommand(ctx, trimmed);
    if (userExpansion) {
      if (userExpansion.model) {
        ctx.setTurnModelOverride(userExpansion.model);
      }
      const markerMessage: MessageParam = {
        role: "user",
        content: userExpansion.markerContent,
      };
      ctx.setMessages([...ctx.getMessages(), markerMessage]);
      yield { type: "messages_updated", messages: [...ctx.getMessages()] };
      return yield* runTurn(ctx, userExpansion.bodyText);
    }

    // User-invoked skill: `/skill-name [args]`. Resolve the skill against
    // the registry; if it matches, expand into the source's two-message
    // pattern and submit normally. Falls through to handleCommand() for
    // /help, /mcp, /clear, etc. when no skill matches.
    //
    // Source reference (claude-code-source-code/src/utils/processUserInput
    // /processSlashCommand.tsx ~ line 1237 `getMessagesForPromptSlashCommand`):
    //
    //   const messages = [
    //     createUserMessage({ content: metadata }),                  // visible bubble
    //     createUserMessage({ content: skillBody, isMeta: true }),   // hidden, model-only
    //     ...
    //   ]
    //
    // The metadata message wraps `<command-name>/foo</command-name>` +
    // `<command-message>foo</command-message>` + `<command-args>...</...>`
    // tags. The UI's `UserCommandMessage` extracts those tags and renders
    // a styled "❯ /foo args" command bubble that stays in the transcript
    // forever (unlike a transient SystemNotice). The body message is
    // marked `isMeta: true` so the UI hides it from the human view while
    // the model still receives it as a regular user prompt.
    //
    // We don't have an `isMeta` field on `MessageParam`, so we use a
    // string-prefix sentinel ("[skill_invocation:<name>]\n") for the body
    // and the source's exact XML format for the marker — both matched in
    // ConversationView.
    const skillExpansion = tryExpandSkillCommand(ctx, trimmed);
    if (skillExpansion) {
      const markerMessage: MessageParam = {
        role: "user",
        content: skillExpansion.markerContent,
      };
      ctx.setMessages([...ctx.getMessages(), markerMessage]);
      yield { type: "messages_updated", messages: [...ctx.getMessages()] };
      return yield* runTurn(ctx, skillExpansion.bodyText);
    }
    return yield* ctx.runCommand(trimmed);
  }

  return yield* runTurn(ctx, trimmed);
}

/**
 * Expand `/skill-name [args]` into the two-message pattern source uses:
 *   - `markerContent` — short XML block consumed by the UI to render a
 *     styled "❯ /skill-name args" command bubble in the transcript.
 *   - `bodyText` — the substituted SKILL.md body that becomes the actual
 *     prompt for the model. Prefixed with `[skill_invocation:<name>]\n`
 *     so the conversation view filters it out (the marker bubble already
 *     tells the user what they ran; rendering the SKILL.md body as a
 *     giant user dump is exactly the UX bug we're fixing).
 *
 * Returns null when the input doesn't match any loaded skill — the caller
 * falls back to the generic /command dispatcher in that case.
 */
function tryExpandSkillCommand(
  ctx: TurnContext,
  input: string,
): { skill: Skill; markerContent: string; bodyText: string } | null {
  const match = input.match(/^\/([a-zA-Z0-9_:-]+)(?:\s+(.*))?$/);
  if (!match) return null;
  const [, name, rawArgs] = match;
  const skill = findSkill(name);
  if (!skill) return null;

  const args = rawArgs?.trim() ?? "";
  const dir = skill.baseDir.split(/[\\/]/).join("/");
  const sessionId = ctx.sessionId ?? "unknown-session";

  // Inject allowed-tools into session-allow rules now (the user just
  // explicitly asked for this skill to run — no need to re-prompt for
  // each tool call inside it). Same effect as the SkillTool's
  // contextModifier when the model invokes a skill.
  if (skill.frontmatter.allowedTools.length > 0) {
    ctx.addSessionAllowRules(skill.frontmatter.allowedTools);
  }

  // Stage 34: a skill can declare a reasoning-effort level; invoking it
  // sets the session effort (maps to output_config.effort on Anthropic).
  if (skill.frontmatter.effort) {
    setSessionEffortLevel(skill.frontmatter.effort);
  }

  const body = skill.body
    .replaceAll("${CLAUDE_SKILL_DIR}", dir)
    .replaceAll("${CLAUDE_SESSION_ID}", sessionId)
    .replaceAll("$ARGUMENTS", args);

  // Match `formatCommandInputTags` from source/utils/messages.ts:577.
  // ConversationView's command-bubble renderer parses these exact tags;
  // changing the format here also requires updating extractCommandTag().
  const markerLines = [
    `<command-message>${skill.name}</command-message>`,
    `<command-name>/${skill.name}</command-name>`,
  ];
  if (args) {
    markerLines.push(`<command-args>${args}</command-args>`);
  }
  const markerContent = markerLines.join("\n");

  const header =
    `[skill_invocation:${skill.name}]\n` +
    `Run skill "${skill.name}" with the following instructions. ` +
    `Base directory for this skill: ${dir}.\n\n`;
  return { skill, markerContent, bodyText: header + body };
}

/**
 * Stage 23: expand `/command-name [args]` into the same two-message
 * pattern as skills. The visible marker renders a "❯ /command args"
 * bubble; the hidden body (prefixed `[command_invocation:<name>]`) carries
 * the substituted prompt template to the model.
 *
 * Returns null when:
 *   - the input doesn't look like a slash command, OR
 *   - the name is a reserved built-in (so `/help` etc. reach handleCommand), OR
 *   - no user command with that name is loaded.
 */
function tryExpandUserCommand(
  ctx: TurnContext,
  input: string,
): { command: UserCommand; markerContent: string; bodyText: string; model?: string } | null {
  // Command names may contain `:` (namespace) in addition to skill chars.
  const match = input.match(/^\/([a-zA-Z0-9_:-]+)(?:\s+(.*))?$/);
  if (!match) return null;
  const [, name, rawArgs] = match;
  if (isBuiltinCommandName(name)) return null;

  const command = findUserCommand(name);
  if (!command) return null;

  const args = rawArgs?.trim() ?? "";

  // Honour the command's allowed-tools whitelist by pre-authorizing those
  // tools for this session (same as skills) — the user explicitly invoked
  // the command, so we don't re-prompt for each internal tool call.
  if (command.allowedTools.length > 0) {
    ctx.addSessionAllowRules(command.allowedTools);
  }

  const body = substituteArguments(command.body, args);

  const markerLines = [
    `<command-message>${command.name}</command-message>`,
    `<command-name>/${command.name}</command-name>`,
  ];
  if (args) {
    markerLines.push(`<command-args>${args}</command-args>`);
  }
  const markerContent = markerLines.join("\n");

  const bodyText = `[command_invocation:${command.name}]\n${body}`;
  return { command, markerContent, bodyText, model: command.model };
}
