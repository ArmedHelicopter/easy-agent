#!/usr/bin/env tsx
/**
 * Local (and CI-fixture) measurement of skill listing size per agent.
 * Does not assert the 1696-skill dump — `.easy-agent/` is gitignored.
 */
import { bootstrapSkills } from "../../src/services/skills/bootstrap.js";
import { bootstrapAgents } from "../../src/agents/bootstrap.js";
import {
  getAllUserInvocableSkills,
  getGlobalSkills,
  getSkillsByGroups,
  setSkills,
  clearSkills,
} from "../../src/services/skills/registry.js";
import { getAllAgents } from "../../src/agents/registry.js";
import {
  formatSkillsSystemReminder,
  getSkillCharBudget,
} from "../../src/services/skills/budget.js";
import { formatAgentsSystemReminder } from "../../src/agents/promptInjection.js";
import { loadSkillsFromDir } from "../../src/services/skills/loadSkillsDir.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

function reportPool(
  label: string,
  skillCount: number,
  reminder: string,
): void {
  const lines = reminder.split("\n").filter((l) => l.startsWith("- "));
  const withDesc = lines.filter((l) => l.includes(": ")).length;
  const mode =
    withDesc === 0 ? "names-only" : withDesc === lines.length ? "with-desc" : "mixed";
  console.log(
    JSON.stringify({
      agent: label,
      skillCount,
      reminderChars: reminder.length,
      estTokens: Math.round(reminder.length / 4),
      listed: lines.length,
      withDesc,
      mode,
    }),
  );
}

const fixture = process.argv.includes("--fixture");

if (fixture) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../fixtures/skill-routing/skills");
  const { skills } = await loadSkillsFromDir(root, "project");
  clearSkills();
  setSkills(skills);
  console.log("budget_chars", getSkillCharBudget());
  console.log("loaded_fixture", skills.length);
  reportPool("global", getGlobalSkills().length, formatSkillsSystemReminder(getGlobalSkills()));
  for (const g of ["docking", "genomics", "single_cell"]) {
    const s = getSkillsByGroups([g]);
    reportPool(g, s.length, formatSkillsSystemReminder(s));
  }
  clearSkills();
} else {
  await bootstrapSkills(process.cwd());
  await bootstrapAgents(process.cwd());
  const all = getAllUserInvocableSkills();
  const global = getGlobalSkills();
  console.log("budget_chars", getSkillCharBudget());
  console.log("all", all.length, "global", global.length);
  reportPool(
    "main",
    global.length,
    formatSkillsSystemReminder(global) + formatAgentsSystemReminder(getAllAgents()),
  );
  for (const a of getAllAgents()) {
    const groups = a.skillGroups ?? [];
    const skills = groups.length ? getSkillsByGroups(groups) : [];
    reportPool(a.agentType, skills.length, formatSkillsSystemReminder(skills.slice(0, 8)));
  }
}
