import { test } from "node:test";
import assert from "node:assert/strict";
import {
  getSubagentSkillAccessCap,
  getSubagentSkillListingCap,
  selectSubagentSkillSet,
  SUBAGENT_SKILL_ACCESS_CAP,
  SUBAGENT_SKILL_LISTING_CAP,
} from "../../src/services/skills/subagentCap.js";
import { clearSkills, setSkills } from "../../src/services/skills/registry.js";
import { createScopedSkillTool } from "../../src/tools/skillTool.js";
import { createSkillSearchTool } from "../../src/tools/skillSearchTool.js";
import { toolResultText, type ToolContext } from "../../src/tools/Tool.js";
import type { Skill } from "../../src/types/types.js";

function mockSkill(name: string, group: string, bodyExtra = ""): Skill {
  return {
    name,
    description: `Description for ${name} used in capacity tests ${bodyExtra}`.padEnd(48, "."),
    body: `Body for ${name}. ${bodyExtra} Args: $ARGUMENTS`,
    filePath: `/mock/skills/${name}/SKILL.md`,
    baseDir: `/mock/skills/${name}`,
    source: "project",
    group,
    groups: [group],
    preconditionStatus: "none",
    skillId: `project:${group}:${name}`,
    frontmatter: {
      allowedTools: [],
      disableModelInvocation: false,
      hasForkContext: false,
      group,
      groups: [group],
      preconditionStatus: "none",
      raw: {},
    },
  };
}

function ctx(): ToolContext {
  return { cwd: process.cwd(), sessionId: "cap-test" };
}

test("default caps match Li 2026 (listing 20, access 50)", () => {
  delete process.env["EASY_AGENT_SUBAGENT_SKILL_ACCESS_CAP"];
  delete process.env["EASY_AGENT_SUBAGENT_SKILL_LISTING_CAP"];
  assert.equal(SUBAGENT_SKILL_ACCESS_CAP, 50);
  assert.equal(SUBAGENT_SKILL_LISTING_CAP, 20);
  assert.equal(getSubagentSkillAccessCap(), 50);
  assert.equal(getSubagentSkillListingCap(), 20);
});

test("env overrides access cap", () => {
  process.env["EASY_AGENT_SUBAGENT_SKILL_ACCESS_CAP"] = "10";
  try {
    assert.equal(getSubagentSkillAccessCap(), 10);
    assert.equal(getSubagentSkillListingCap(), 10);
  } finally {
    delete process.env["EASY_AGENT_SUBAGENT_SKILL_ACCESS_CAP"];
  }
});

test("80-skill group is cut to access 50 and listing 20", () => {
  const skills = Array.from({ length: 80 }, (_, i) =>
    mockSkill(`cap-skill-${String(i).padStart(2, "0")}`, "cap-group", i === 3 ? "pocket vina pdbqt" : ""),
  );
  clearSkills();
  setSkills(skills);
  const selected = selectSubagentSkillSet({
    groups: ["cap-group"],
    prompt: "dock into a known pocket with vina pdbqt",
  });
  assert.equal(selected.candidates.length, 80);
  assert.equal(selected.accessSet.length, 50);
  assert.equal(selected.listingSet.length, 20);
  assert.equal(selected.truncated, true);
  assert.ok(selected.accessSet.some((s) => s.name === "cap-skill-03"));
  clearSkills();
});

test("allowlisted Skill rejects the 51st skill and SkillSearch stays in the pool", async () => {
  const skills = Array.from({ length: 80 }, (_, i) =>
    mockSkill(`cap-skill-${String(i).padStart(2, "0")}`, "cap-group"),
  );
  clearSkills();
  setSkills(skills);
  const selected = selectSubagentSkillSet({
    groups: ["cap-group"],
    prompt: "generic task",
  });
  assert.equal(selected.accessSet.length, 50);

  const tool = createScopedSkillTool(["cap-group"], { allowlist: selected.accessSet });
  const accessNames = new Set(selected.accessSet.map((s) => s.name));
  const outsider = skills.find((s) => !accessNames.has(s.name));
  assert.ok(outsider);

  const denied = await tool.call({ skill: outsider.name }, ctx());
  assert.equal(denied.isError, true);
  assert.match(toolResultText(denied.content), /not available|capped at 50/i);

  const insider = selected.accessSet[0];
  assert.ok(insider);
  const allowed = await tool.call({ skill: insider.name }, ctx());
  assert.equal(Boolean(allowed.isError), false, toolResultText(allowed.content));

  const search = createSkillSearchTool(["cap-group"], { pool: selected.accessSet });
  const hit = await search.call({ query: insider.name.replace(/-/g, " ") }, ctx());
  const text = toolResultText(hit.content);
  assert.doesNotMatch(text, new RegExp(outsider.name));
  clearSkills();
});
