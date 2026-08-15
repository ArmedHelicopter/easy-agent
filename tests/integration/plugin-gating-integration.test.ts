#!/usr/bin/env tsx
/**
 * Integration Test: Plugin System (Stage 35) + Scientific Precondition Type-Gating.
 *
 * Verifies that:
 * 1. `loadPlugin` successfully parses `scientificPreconditions` in `plugin.json`.
 * 2. Skills inside scientific plugins preserve their 5-predicate `preconditions` and `skillGroups`.
 * 3. Scoped expert sub-agents inside plugins inherit their scoped skill tools.
 * 4. `getGatedSkills()` filters plugin-provided skills and records rejections into `auditChannel` with pluginId provenance.
 * 5. `SkillSearch` correctly displays `[Plugin: <pluginId>]` provenance and validity contracts.
 */

import { test } from "node:test";
import * as path from "node:path";
import { loadPlugin } from "../../src/plugins/loader.js";
import { setSkills, getGatedSkills } from "../../src/services/skills/registry.js";
import { skillSearchTool } from "../../src/tools/skillSearchTool.js";
import { toolResultText, type ToolContext } from "../../src/tools/Tool.js";
import { auditChannel } from "../../src/services/skills/auditChannel.js";
import type { SessionScientificState } from "../../src/services/skills/types/scientificTypes.js";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`  ❌ FAIL: ${message}`);
    throw new Error("test assertion failed");
  }
  console.log(`  ✓ ${message}`);
}

async function main(): Promise<void> {
  console.log("==========================================================================");
  console.log(" 🧪 Test Suite: Plugin System + Scientific Type-Gating Integration");
  console.log("==========================================================================\n");

  const pluginRoot = path.resolve(process.cwd(), "plugins/bioclaw-core");
  const pluginId = "bioclaw-core@local";

  // ─── Step 1: Load Scientific Plugin via Stage 35 Plugin Loader ─────────
  console.log("[1] Loading Reference Plugin 'bioclaw-core' via loadPlugin()...");
  const t0 = performance.now();
  const loadedPlugin = await loadPlugin({
    root: pluginRoot,
    pluginId,
    strict: true,
  });
  const loadDuration = (performance.now() - t0).toFixed(2);

  console.log(`  ➔ Plugin loaded in ${loadDuration}ms`);
  console.log(
    `  ➔ Discovered ${loadedPlugin.skills.length} skills, ${loadedPlugin.agents.length} expert agents`,
  );

  assert(loadedPlugin.errors.length === 0, "Plugin loaded without manifest or path errors");
  assert(loadedPlugin.manifest.name === "bioclaw-core", "Manifest name is 'bioclaw-core'");
  assert(
    loadedPlugin.manifest.scientificPreconditions?.domainCategory === "molecular_docking",
    "Scientific preconditions metadata parsed from manifest",
  );
  assert(
    loadedPlugin.manifest.scientificPreconditions?.expertGroups?.includes("docking") === true,
    "Declared expert groups include 'docking'",
  );

  // ─── Step 2: Verify Preconditions and Scopes on Loaded Plugin Skills ───
  console.log("\n[2] Verifying Scientific Preconditions on Plugin Skills...");
  const vinaSkill = loadedPlugin.skills.find((s) => s.name.includes("autodock-vina"));
  const diffdockSkill = loadedPlugin.skills.find((s) => s.name.includes("diffdock"));

  assert(vinaSkill !== undefined, "autodock-vina skill found in plugin");
  assert(vinaSkill?.pluginId === pluginId, "Skill stamped with owning pluginId");
  assert(vinaSkill?.preconditions?.category === "docking", "Vina preserves category: 'docking'");
  assert(
    vinaSkill?.preconditions?.accepts?.ligand?.includes("pdbqt") === true,
    "Vina accepts ligand: ['pdbqt']",
  );
  assert(
    vinaSkill?.preconditions?.requires_state?.includes("pocket_defined") === true,
    "Vina requires_state: ['pocket_defined']",
  );

  assert(diffdockSkill !== undefined, "diffdock skill found in plugin");
  assert(
    diffdockSkill?.preconditions?.search_scope?.includes("blind") === true,
    "DiffDock search_scope includes 'blind'",
  );

  // Verify expert agent loaded from plugin
  const drugHunterAgent = loadedPlugin.agents.find((a) => a.agentType.includes("drug-hunter"));
  assert(drugHunterAgent !== undefined, "drug-hunter expert agent found in plugin");
  assert(
    drugHunterAgent?.skillGroups?.includes("docking") === true,
    "drug-hunter declared skillGroups: ['docking', 'scientific']",
  );

  // ─── Step 3: Register Plugin Skills and Run Dynamic Gating ────────────
  console.log("\n[3] Testing Dynamic Precondition Gating across Plugin Boundary...");
  auditChannel.clear();
  setSkills(loadedPlugin.skills);

  // Session State: 2D SMILES + Experimental PDB (blind search, no pocket yet)
  const sessionTurn1: SessionScientificState = {
    artifacts: new Map(),
    activeLigand: { id: "lig1", kind: "ligand", format: "smiles_2d", rotatableBonds: 5 },
    activeReceptor: { id: "rec1", kind: "receptor", format: "pdb_experimental" },
    searchScope: "blind",
    bindingMode: "noncovalent",
    pipelineStates: new Set(),
  };

  const tg0 = performance.now();
  const gatedTurn1 = getGatedSkills(["docking"], sessionTurn1);
  const gatingDuration = (performance.now() - tg0).toFixed(3);

  const activeToolNames = gatedTurn1.skills.map((s) => s.name);
  console.log(`  ➔ Gating evaluated in ${gatingDuration}ms`);
  console.log(`  ➔ Active Tools in Prompt: [${activeToolNames.join(", ")}]`);

  assert(
    activeToolNames.some((n) => n.includes("diffdock")),
    "DiffDock allowed for 2D blind docking",
  );
  assert(
    activeToolNames.some((n) => n.includes("rdkit-ligand-prep")),
    "RDKit prep allowed for 2D SMILES",
  );
  assert(
    !activeToolNames.some((n) => n.includes("autodock-vina")),
    "Vina blocked on 2D SMILES (needs PDBQT & pocket)",
  );

  // ─── Step 4: Verify Audit Channel Provenance Tracking ─────────────────
  console.log("\n[4] Inspecting Audit Channel for Plugin Provenance...");
  const auditRecords = auditChannel.getRecords();
  console.log(`  ➔ Audit Channel recorded ${auditRecords.length} excluded tools`);

  const vinaAudit = auditRecords.find((r) => r.toolName.includes("autodock-vina"));
  assert(vinaAudit !== undefined, "Vina rejection record exists in audit channel");
  assert(vinaAudit?.pluginId === pluginId, "Audit record correctly identifies source pluginId");
  assert(
    vinaAudit?.rejectionReasons.some((r) => r.includes("pdbqt") || r.includes("pocket_defined")) ===
      true,
    "Audit record details causal format & state missing reasons",
  );

  // ─── Step 5: SkillSearch with Plugin Provenance ───────────────────────
  console.log("\n[5] Testing SkillSearch Tool with Plugin Provenance Output...");
  const mockContext: ToolContext = {
    cwd: process.cwd(),
    sessionId: "integration-session",
  };

  const searchRes = await skillSearchTool.call({ query: "docking", showGated: true }, mockContext);
  const searchOutput = toolResultText(searchRes.content);
  console.log(
    "  SkillSearch Output:\n" +
      searchOutput
        .split("\n")
        .map((l) => "    " + l)
        .join("\n"),
  );

  assert(
    searchOutput.includes(`[Plugin: ${pluginId}]`),
    "SkillSearch outputs '[Plugin: bioclaw-core@local]' provenance badge",
  );
  assert(searchOutput.includes("[Contract:"), "SkillSearch outputs physical contract summary");
  assert(searchOutput.includes("Audit Channel"), "SkillSearch appends audit channel diagnostics");

  console.log("\n==========================================================================");
  console.log(" ✅ Plugin System + Scientific Type-Gating Integration PASSED 100%!");
  console.log("==========================================================================\n");
}

test("plugin gating integration", async () => {
  await main();
});
