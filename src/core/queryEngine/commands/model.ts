/**
 * `/model [name|list|default]` — inspect or switch the active model.
 * Extracted verbatim from queryEngine.ts; behavior is unchanged.
 */

import type { ModelProfile } from "../../../services/api/providers/profile.js";
import type { QueryEngineEvent } from "../types.js";
import type { CommandContext } from "./context.js";

export async function* handleModelCommand(
  ctx: CommandContext,
  args: string[],
): AsyncGenerator<QueryEngineEvent, { handled: boolean }> {
  const nextModel = args.join(" ").trim();
  const { loadProfiles } = await import("../../../services/api/providers/profile.js");

  const emptyProfiles: Record<string, ModelProfile> = {};

  if (!nextModel) {
    const { profiles } = await loadProfiles(ctx.cwd).catch(() => ({ profiles: emptyProfiles }));
    const ids = Object.keys(profiles);
    yield {
      type: "command",
      kind: "info",
      message: [
        "Model status",
        `- Active model: ${ctx.getActiveModel()}`,
        `- Source: ${ctx.getModelSource()}`,
        `- Default model: ${ctx.defaultModel}`,
        ctx.getSessionModelOverride()
          ? `- Session override: ${ctx.getSessionModelOverride()}`
          : "- Session override: none",
        ids.length
          ? `- Declared profiles: ${ids.join(", ")}`
          : "- Declared profiles: none (set them in settings.json `models`)",
        "- Usage: /model <name|profile> to override for this session",
        "- Usage: /model list to see profiles, /model default to clear the override",
      ].join("\n"),
    };
    return { handled: true };
  }

  if (nextModel === "list") {
    const { profiles, defaultModel, warnings } = await loadProfiles(ctx.cwd).catch(() => ({
      profiles: emptyProfiles,
      defaultModel: undefined as string | undefined,
      warnings: [] as string[],
    }));
    const ids = Object.keys(profiles);
    const lines: string[] = ["Model profiles"];
    if (ids.length === 0) {
      lines.push("  (none declared — add a `models` block to settings.json)");
    } else {
      for (const id of ids) {
        const p = profiles[id]!;
        const marker =
          id === ctx.getActiveModel() ? " (active)" : defaultModel === id ? " (default)" : "";
        lines.push(
          `  ${id}${marker} · ${p.protocol} · ${p.model}${p.baseURL ? ` · ${p.baseURL}` : ""}`,
        );
      }
    }
    for (const w of warnings) lines.push(`  ⚠ ${w}`);
    lines.push("", "Switch with /model <id>; clear with /model default.");
    yield { type: "command", kind: "info", message: lines.join("\n") };
    return { handled: true };
  }

  if (nextModel === "default") {
    ctx.setSessionModelOverride(null);
    const activeModel = ctx.getActiveModel();
    yield { type: "model_changed", model: activeModel, source: "default" };
    yield {
      type: "command",
      kind: "info",
      message: [
        "Model updated",
        `- Active model: ${activeModel}`,
        "- Source: default",
        "- Session override cleared",
      ].join("\n"),
    };
    return { handled: true };
  }

  // Annotate the switch with the resolved protocol when it matches a
  // declared profile (helps the user confirm they hit the right one).
  const { profiles } = await loadProfiles(ctx.cwd).catch(() => ({ profiles: emptyProfiles }));
  const matched = profiles[nextModel];
  ctx.setSessionModelOverride(nextModel);
  yield { type: "model_changed", model: nextModel, source: "session" };
  yield {
    type: "command",
    kind: "info",
    message: [
      "Model updated",
      `- Active model: ${nextModel}`,
      matched
        ? `- Protocol: ${matched.protocol} · upstream model: ${matched.model}`
        : "- Protocol: anthropic (raw model name)",
      "- Source: session",
      `- Default model remains: ${ctx.defaultModel}`,
    ].join("\n"),
  };
  return { handled: true };
}
