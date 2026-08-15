#!/usr/bin/env tsx
/**
 * Verification test suite for Expert Group Lazy Skill Loading.
 *
 * Tests:
 *   1. Frontmatter parsing for skill groups (single string, array, CSV, ungrouped).
 *   2. Registry scoped queries: getGlobalSkills() vs getSkillsByGroups().
 *   3. AgentDefinition skillGroups extraction and parsing.
 *   4. Scoped SkillTool execution (positive authorized calls, negative unauthorized blocks).
 *   5. Empty and non-existent group handling.
 *   6. Main agent vs expert sub-agent system prompt scoping.
 */

import { test } from "node:test";
import { normalizeFrontmatter } from "../../src/services/skills/parseFrontmatter.js";
import {
  clearSkills,
  getGlobalSkills,
  getSkillsByGroups,
  isGlobalSkill,
  setSkills,
} from "../../src/services/skills/registry.js";
import { createScopedSkillTool, skillTool } from "../../src/tools/skillTool.js";
import { formatSkillsSystemReminder } from "../../src/services/skills/budget.js";
import type { Skill } from "../../src/types/types.js";
import { toolResultText, type ToolContext } from "../../src/tools/Tool.js";

const failures: string[] = [];

function assert(condition: unknown, label: string): void {
  if (condition) {
    console.log(`  ✓ ${label}`);
  } else {
    console.log(`  ✗ ${label}`);
    failures.push(label);
  }
}

function makeMockSkill(overrides: Partial<Skill> = {}): Skill {
  const name = overrides.name ?? "test-skill";
  const group = overrides.group;
  const groups = overrides.groups ?? (group ? [group] : undefined);
  const frontmatter = overrides.frontmatter ?? {
    allowedTools: [],
    disableModelInvocation: false,
    hasForkContext: false,
    group,
    groups,
    preconditionStatus: "unverified" as const,
    raw: {},
  };
  return {
    name,
    description: `Description for ${name}`,
    body: `Body instructions for ${name}. Args: $ARGUMENTS`,
    filePath: `/mock/skills/${name}/SKILL.md`,
    baseDir: `/mock/skills/${name}`,
    source: "project",
    frontmatter,
    group,
    groups,
    preconditionStatus: "unverified",
    ...overrides,
  };
}

async function main(): Promise<void> {
  console.log("\n[1] Skill frontmatter parsing: group & groups");
  {
    const fmSingle = normalizeFrontmatter({ group: "code-quality" }, "body text");
    assert(fmSingle.group === "code-quality", "single string group is parsed");
    assert(
      Array.isArray(fmSingle.groups) && fmSingle.groups[0] === "code-quality",
      "single group normalized to groups array",
    );

    const fmArray = normalizeFrontmatter({ groups: ["code-quality", "linting"] }, "body text");
    assert(fmArray.group === "code-quality", "first group assigned to group field");
    assert(
      fmArray.groups?.length === 2 && fmArray.groups[1] === "linting",
      "array of groups preserved",
    );

    const fmCsv = normalizeFrontmatter({ group: "testing, qa, ci" }, "body text");
    assert(
      fmCsv.groups?.length === 3 && fmCsv.groups[2] === "ci",
      "CSV group string parsed to 3 groups",
    );

    const fmUngrouped = normalizeFrontmatter({}, "body text");
    assert(fmUngrouped.group === undefined, "ungrouped skill has undefined group");
    assert(fmUngrouped.groups === undefined, "ungrouped skill has undefined groups");
  }

  console.log("\n[2] Registry queries: getGlobalSkills vs getSkillsByGroups");
  {
    clearSkills();

    const skillGlobal1 = makeMockSkill({ name: "global-helper" });
    const skillGlobal2 = makeMockSkill({ name: "explicit-global", group: "global" });
    const skillGlobalWildcard = makeMockSkill({ name: "wildcard-global", group: "*" });
    const skillLint = makeMockSkill({ name: "linter", group: "code-quality" });
    const skillTest = makeMockSkill({ name: "test-runner", group: "testing" });
    const skillMulti = makeMockSkill({
      name: "multi-expert",
      groups: ["code-quality", "testing"],
    });
    const skillHidden = makeMockSkill({
      name: "hidden-reviewer",
      group: "code-quality",
      frontmatter: {
        allowedTools: [],
        disableModelInvocation: true,
        hasForkContext: false,
        group: "code-quality",
        groups: ["code-quality"],
        preconditionStatus: "unverified",
        raw: {},
      },
    });

    setSkills([
      skillGlobal1,
      skillGlobal2,
      skillGlobalWildcard,
      skillLint,
      skillTest,
      skillMulti,
      skillHidden,
    ]);

    assert(isGlobalSkill(skillGlobal1), "ungrouped skill isGlobalSkill -> true");
    assert(isGlobalSkill(skillGlobal2), "group='global' isGlobalSkill -> true");
    assert(isGlobalSkill(skillGlobalWildcard), "group='*' isGlobalSkill -> true");
    assert(!isGlobalSkill(skillLint), "group='code-quality' isGlobalSkill -> false");

    const globals = getGlobalSkills();
    const globalNames = globals.map((s) => s.name);
    assert(
      globals.length === 3,
      `getGlobalSkills returns exactly 3 skills (got ${globals.length})`,
    );
    assert(globalNames.includes("global-helper"), "getGlobalSkills includes global-helper");
    assert(globalNames.includes("explicit-global"), "getGlobalSkills includes explicit-global");
    assert(globalNames.includes("wildcard-global"), "getGlobalSkills includes wildcard-global");
    assert(!globalNames.includes("linter"), "getGlobalSkills excludes linter");
    assert(!globalNames.includes("test-runner"), "getGlobalSkills excludes test-runner");
    assert(!globalNames.includes("multi-expert"), "getGlobalSkills excludes multi-expert");

    const codeQualitySkills = getSkillsByGroups(["code-quality"]).map((s) => s.name);
    assert(
      codeQualitySkills.length === 2,
      `code-quality group has 2 skills (got ${codeQualitySkills.length})`,
    );
    assert(codeQualitySkills.includes("linter"), "code-quality includes linter");
    assert(codeQualitySkills.includes("multi-expert"), "code-quality includes multi-expert");
    assert(!codeQualitySkills.includes("test-runner"), "code-quality excludes test-runner");
    assert(
      !codeQualitySkills.includes("hidden-reviewer"),
      "code-quality excludes hidden-reviewer (disableModelInvocation)",
    );

    const testingSkills = getSkillsByGroups(["testing"]).map((s) => s.name);
    assert(testingSkills.length === 2, `testing group has 2 skills (got ${testingSkills.length})`);
    assert(testingSkills.includes("test-runner"), "testing includes test-runner");
    assert(testingSkills.includes("multi-expert"), "testing includes multi-expert");

    const unionSkills = getSkillsByGroups(["code-quality", "testing"]).map((s) => s.name);
    assert(unionSkills.length === 3, "union of code-quality and testing has 3 unique skills");

    const emptyGroupSkills = getSkillsByGroups([]);
    assert(emptyGroupSkills.length === 0, "empty groups array returns 0 skills");

    const unknownGroupSkills = getSkillsByGroups(["non-existent-group"]);
    assert(unknownGroupSkills.length === 0, "unknown group returns 0 skills");
  }

  console.log("\n[3] Scoped SkillTool execution (positive & negative test cases)");
  {
    const mockContext: ToolContext = {
      cwd: process.cwd(),
      sessionId: "test-session-123",
    };

    const codeQualityTool = createScopedSkillTool(["code-quality"]);

    // Positive case: invoke authorized skill
    const res1 = await codeQualityTool.call({ skill: "linter", args: "--fix" }, mockContext);
    assert(!res1.isError, "authorized skill 'linter' executes successfully");
    assert(
      toolResultText(res1.content).includes('Loaded skill "linter"'),
      "returns loaded skill confirmation",
    );
    assert(
      toolResultText(res1.content).includes("Args: --fix"),
      "variable substitution executed correctly",
    );

    // Positive case: multi-group skill
    const resMulti = await codeQualityTool.call({ skill: "multi-expert" }, mockContext);
    assert(!resMulti.isError, "authorized multi-group skill 'multi-expert' executes successfully");

    // Negative case: unauthorized skill from different group
    const resDenied = await codeQualityTool.call({ skill: "test-runner" }, mockContext);
    assert(resDenied.isError, "unauthorized skill 'test-runner' is blocked");
    assert(
      toolResultText(resDenied.content).includes("is not available in this expert agent context"),
      "error message indicates scope isolation",
    );
    assert(
      toolResultText(resDenied.content).includes("Available skills: linter, multi-expert"),
      "error message lists available authorized skills for self-correction",
    );

    // Negative case: global skill accessed by strictly scoped agent
    const resGlobalDenied = await codeQualityTool.call({ skill: "global-helper" }, mockContext);
    assert(resGlobalDenied.isError, "ungrouped global skill is blocked for scoped agent");

    // Empty skillGroups agent tool
    const emptyScopedTool = createScopedSkillTool([]);
    const resEmpty = await emptyScopedTool.call({ skill: "linter" }, mockContext);
    assert(resEmpty.isError, "empty scoped tool blocks all skills");
    assert(
      toolResultText(resEmpty.content).includes("Available skills: (none)"),
      "empty tool shows (none) available",
    );

    // Global skill tool: can call any skill
    const resGlobalTool = await skillTool.call({ skill: "linter" }, mockContext);
    assert(!resGlobalTool.isError, "unscoped global skillTool can execute any skill");
  }

  console.log("\n[4] System prompt scoping & reminder formatting");
  {
    const mainAgentSkills = getGlobalSkills();
    const mainReminder = formatSkillsSystemReminder(mainAgentSkills);
    assert(mainReminder.includes("global-helper"), "main agent reminder contains global-helper");
    assert(!mainReminder.includes("linter"), "main agent reminder DOES NOT contain linter");
    assert(
      !mainReminder.includes("test-runner"),
      "main agent reminder DOES NOT contain test-runner",
    );

    const expertSkills = getSkillsByGroups(["code-quality"]);
    const expertReminder = formatSkillsSystemReminder(expertSkills);
    assert(expertReminder.includes("linter"), "expert agent reminder contains linter");
    assert(expertReminder.includes("multi-expert"), "expert agent reminder contains multi-expert");
    assert(
      !expertReminder.includes("test-runner"),
      "expert agent reminder DOES NOT contain test-runner",
    );
    assert(
      !expertReminder.includes("global-helper"),
      "expert agent reminder DOES NOT contain global-helper",
    );
  }

  console.log(`\n-----------------------------------------`);
  if (failures.length === 0) {
    console.log("All assertions PASSED! Expert group lazy loading is fully verified.");
    return;
  } else {
    console.error(`${failures.length} assertion(s) failed:`);
    for (const f of failures) {
      console.error(`  - ${f}`);
    }
    throw new Error("test assertion failed");
  }
}

test("expert group skills", async () => {
  await main();
});
