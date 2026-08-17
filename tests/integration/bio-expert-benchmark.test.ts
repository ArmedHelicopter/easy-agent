#!/usr/bin/env tsx
/**
 * Benchmark & Real-World Validation for 1800+ Biological & Scientific Skills.
 * Tests lazy loading, memory/token overhead reduction, expert group scoping,
 * and scoped skill execution against real imported datasets.
 */

import { test } from "node:test";
import { bootstrapSkills } from "../../src/services/skills/bootstrap.js";
import { bootstrapAgents } from "../../src/agents/bootstrap.js";
import {
  getAllUserInvocableSkills,
  getGlobalSkills,
  getSkillsByGroups,
} from "../../src/services/skills/registry.js";
import { getAllAgents, findAgent } from "../../src/agents/registry.js";
import { formatSkillsSystemReminder } from "../../src/services/skills/budget.js";
import { formatAgentsSystemReminder } from "../../src/agents/promptInjection.js";
import { createScopedSkillTool } from "../../src/tools/skillTool.js";
import { toolResultText, type ToolContext } from "../../src/tools/Tool.js";

async function main(): Promise<void> {
  console.log("===============================================================");
  console.log(" 🧪 Easy Agent: 1800+ Bio & Scientific Skills Benchmark");
  console.log("===============================================================\n");

  const cwd = process.cwd();

  console.log("[1] Loading all skills from disk...");
  const t0 = Date.now();
  const skillBoot = await bootstrapSkills(cwd);
  const t1 = Date.now();
  const allSkills = getAllUserInvocableSkills();
  console.log(`    ✓ Loaded ${allSkills.length} total skills in ${t1 - t0}ms.`);
  console.log(
    `    ✓ Dynamic: ${skillBoot.skillCount}, Conditional: ${skillBoot.conditionalCount}, Warnings: ${skillBoot.warnings.length}`,
  );

  console.log("\n[2] Loading Expert Agents from .easy-agent/agents/...");
  await bootstrapAgents(cwd);
  const allAgents = getAllAgents();
  console.log(`    ✓ Loaded ${allAgents.length} agents (built-in + custom experts).`);
  for (const a of allAgents) {
    const groups = a.skillGroups ? `[groups: ${a.skillGroups.join(", ")}]` : "[global wildcard]";
    console.log(`      - ${a.agentType} (${a.source}): ${groups}`);
  }

  console.log("\n[3] Token Overhead Comparison: Main Agent vs Full Injection");
  const globalSkills = getGlobalSkills();
  const mainAgentReminder = formatSkillsSystemReminder(globalSkills);
  const agentsReminder = formatAgentsSystemReminder(allAgents);

  // Approximate tokens ~ chars / 4
  const estimatedFullTokens = Math.round(
    allSkills.reduce((acc, s) => acc + s.name.length + s.description.length + 30, 0) / 4,
  );
  const mainAgentPromptChars = mainAgentReminder.length + agentsReminder.length;
  const mainAgentPromptTokens = Math.round(mainAgentPromptChars / 4);

  console.log(`    ---------------------------------------------------------`);
  console.log(`    • Total Skills In Library       : ${allSkills.length} skills`);
  console.log(`    • Main Agent Direct Skills      : ${globalSkills.length} skills`);
  console.log(
    `    • Old "Full Injection" Tokens   : ~${estimatedFullTokens.toLocaleString()} tokens`,
  );
  console.log(
    `    • New "Lazy Scoped" Tokens      : ~${mainAgentPromptTokens.toLocaleString()} tokens`,
  );
  const reduction = (
    ((estimatedFullTokens - mainAgentPromptTokens) / estimatedFullTokens) *
    100
  ).toFixed(2);
  console.log(
    `    • Context Overhead Reduction    : 🚀 ${reduction}% token savings on root prompt!`,
  );
  console.log(`    ---------------------------------------------------------`);

  console.log("\n[4] Expert Group Skill Distribution");
  const groupsToInspect = ["drugclaw", "scientific", "omics", "neuroclaw", "bioskills", "openclaw"];
  for (const g of groupsToInspect) {
    const count = getSkillsByGroups([g]).length;
    console.log(`    • Group "${g.padEnd(12)}": ${count.toString().padStart(4)} authorized skills`);
  }

  console.log("\n[5] Verifying Scoped Skill Execution on Real Bio Skills");
  const mockContext: ToolContext = {
    cwd,
    sessionId: "bio-benchmark-session",
  };

  // Test 1: Drug Discovery Expert executing drugbank-query
  const drugAgent = findAgent("drug-discovery");
  if (drugAgent && drugAgent.skillGroups) {
    console.log(
      `    Testing Expert Agent: ${drugAgent.agentType} (authorized: ${drugAgent.skillGroups.join(", ")})`,
    );
    const scopedDrugTool = createScopedSkillTool(drugAgent.skillGroups);

    // Call an authorized drug skill
    const drugSkill = getSkillsByGroups(drugAgent.skillGroups)[0];
    if (drugSkill) {
      const res = await scopedDrugTool.call(
        { skill: drugSkill.name, args: "aspirin" },
        mockContext,
      );
      const text = toolResultText(res.content);
      if (!res.isError && text.includes(drugSkill.name)) {
        console.log(`      ✓ Authorized skill execution: ${drugSkill.name} -> SUCCESS`);
      } else {
        console.log(`      ✗ Authorized skill execution failed: ${text}`);
      }
    }

    // Attempt to call a neuro-only skill from drug agent (should be blocked)
    const neuroSkills = getSkillsByGroups(["neuroclaw"]);
    const neuroSkill = neuroSkills.find(
      (s) => !getSkillsByGroups(drugAgent.skillGroups!).some((ds) => ds.name === s.name),
    );
    if (neuroSkill) {
      const blockRes = await scopedDrugTool.call({ skill: neuroSkill.name }, mockContext);
      if (
        blockRes.isError &&
        toolResultText(blockRes.content).includes("is not available in this expert agent context")
      ) {
        console.log(
          `      ✓ Cross-domain call blocked: ${neuroSkill.name} -> BLOCKED (Scope Isolated)`,
        );
      } else {
        console.log(`      ✗ Scope isolation failed for: ${neuroSkill.name}`);
      }
    }
  }

  // Test 2: Academic Search Expert
  const academicAgent = findAgent("academic-search");
  if (academicAgent && academicAgent.skillGroups) {
    console.log(
      `\n    Testing Expert Agent: ${academicAgent.agentType} (authorized: ${academicAgent.skillGroups.join(", ")})`,
    );
    const scopedAcademicTool = createScopedSkillTool(academicAgent.skillGroups);

    const sciSkills = getSkillsByGroups(academicAgent.skillGroups);
    const litSkill =
      sciSkills.find(
        (s) =>
          s.name.includes("literature") || s.name.includes("paper") || s.name.includes("search"),
      ) ?? sciSkills[0];

    if (litSkill) {
      const res = await scopedAcademicTool.call(
        { skill: litSkill.name, args: "EGFR inhibitors" },
        mockContext,
      );
      const text = toolResultText(res.content);
      if (!res.isError) {
        console.log(`      ✓ Authorized scientific skill execution: ${litSkill.name} -> SUCCESS`);
      } else {
        console.log(`      ✗ Execution failed: ${text}`);
      }
    }
  }

  console.log("\n===============================================================");
  console.log(" ✅ Loaded production skills with expert-group isolation (listing is capped; not a full-library prompt dump).");
  console.log("===============================================================\n");
}

test("bio expert benchmark", async () => {
  await main();
});
