import { test } from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatAgentsSystemReminder,
  formatScientificDispatchGuidance,
  hasSkillGroupExperts,
} from "../../src/agents/promptInjection.js";
import { loadAgentsFromDir } from "../../src/agents/loadAgentsDir.js";
import { resolveAgentTools } from "../../src/agents/resolveAgentTools.js";
import type { AgentDefinition } from "../../src/agents/types.js";
import type { Tool } from "../../src/tools/Tool.js";

function stubAgent(agentType: string, opts: Partial<AgentDefinition> = {}): AgentDefinition {
  return {
    agentType,
    whenToUse: opts.whenToUse ?? `${agentType} stub`,
    source: opts.source ?? "project",
    getSystemPrompt: opts.getSystemPrompt ?? (() => agentType),
    ...opts,
  };
}

function stubTool(name: string): Tool {
  return {
    name,
    description: name,
    inputSchema: { type: "object", properties: {} },
    isReadOnly: () => true,
    isEnabled: () => true,
    async call() {
      return { content: name };
    },
  };
}

test("dispatch guidance is absent without skillGroups experts", () => {
  const agents = [
    stubAgent("Explore", { source: "built-in" }),
    stubAgent("general-purpose", { source: "built-in" }),
  ];
  assert.equal(hasSkillGroupExperts(agents), false);
  assert.equal(formatScientificDispatchGuidance(agents), "");
  const reminder = formatAgentsSystemReminder(agents);
  assert.doesNotMatch(reminder, /Scientific dispatch/);
  assert.doesNotMatch(reminder, /catch-all scientific agent/);
});

test("dispatch guidance appears when a skillGroups expert is listed", () => {
  const agents = [
    stubAgent("Explore", { source: "built-in" }),
    stubAgent("docking-expert", { skillGroups: ["docking"] }),
  ];
  assert.equal(hasSkillGroupExperts(agents), true);
  const guidance = formatScientificDispatchGuidance(agents);
  assert.match(guidance, /Scientific dispatch/);
  assert.match(guidance, /never invent a catch-all scientific agent/);
  assert.match(guidance, /is not listed/);
  assert.doesNotMatch(guidance, /send the self-contained report/);
  const reminder = formatAgentsSystemReminder(agents);
  assert.match(reminder, /Scientific dispatch/);
  assert.match(reminder, /docking-expert \[project\]/);
});

test("dispatch names the reviewer only when that agent is listed", () => {
  const agents = [
    stubAgent("docking-expert", { skillGroups: ["docking"] }),
    stubAgent("scientific-reviewer", {
      whenToUse: "Audit a scientific expert report",
      tools: ["Read", "Grep", "Glob"],
      disallowedTools: ["Skill", "SkillSearch"],
    }),
  ];
  const guidance = formatScientificDispatchGuidance(agents);
  assert.match(guidance, /send the self-contained report/);
  assert.doesNotMatch(guidance, /is not listed/);
});

test("project scientific-reviewer has no skillGroups and no Skill tool", async () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const agentsDir = path.resolve(here, "../../.easy-agent/agents");
  const { agents, warnings } = await loadAgentsFromDir(agentsDir, "project");
  const reviewerWarnings = warnings.filter((w) => /scientific-reviewer/i.test(w));
  assert.equal(reviewerWarnings.length, 0, reviewerWarnings.join("\n"));
  const reviewer = agents.find((a) => a.agentType === "scientific-reviewer");
  assert.ok(reviewer, "scientific-reviewer.md must load");
  assert.equal(reviewer.skillGroups, undefined);
  assert.deepEqual(reviewer.tools, ["Read", "Grep", "Glob"]);
  assert.ok(reviewer.disallowedTools?.includes("Skill"));
  assert.ok(reviewer.disallowedTools?.includes("SkillSearch"));
  assert.match(reviewer.getSystemPrompt(), /Verdict: accept \| revise/);
  assert.doesNotMatch(reviewer.getSystemPrompt(), /SkillSearch/);

  const parentPool = ["Agent", "Skill", "SkillSearch", "Read", "Grep", "Glob", "Bash", "Write"].map(
    stubTool,
  );
  const resolved = resolveAgentTools(reviewer, parentPool);
  assert.deepEqual(resolved.resolvedTools.map((t) => t.name).sort(), ["Glob", "Grep", "Read"]);
  assert.equal(resolved.hasWildcard, false);
});
