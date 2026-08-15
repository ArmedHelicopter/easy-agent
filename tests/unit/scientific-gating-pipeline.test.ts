#!/usr/bin/env tsx
/**
 * End-to-End Pipeline Test: Scientific Precondition Type-Gating in Multi-Step Workflow.
 *
 * Simulates a realistic multi-turn scientific workflow:
 * - Step 1: Initial state (2D SMILES + Experimental PDB) -> Gating restricts to blind tools / pocket finders.
 * - Step 2: 3D Generation & Pocket Detection -> Session state accumulates `sdf_3d` + `pocket_defined`.
 * - Step 3: Pocket-Targeted Docking -> Pocket-targeted tools (gnina, smina) become available.
 * - Step 4: SkillSearch & Audit Trail -> Inspects gated-out tools with exact reasons.
 */

import { test } from "node:test";
import { setSkills, getGatedSkills } from "../../src/services/skills/registry.js";
import { skillSearchTool } from "../../src/tools/skillSearchTool.js";
import { toolResultText, type ToolContext } from "../../src/tools/Tool.js";
import type { Skill } from "../../src/types/types.js";
import type { SessionScientificState } from "../../src/services/skills/types/scientificTypes.js";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`  ❌ FAIL: ${message}`);
    throw new Error("test assertion failed");
  }
  console.log(`  ✓ ${message}`);
}

function createSkill(
  name: string,
  desc: string,
  group: string,
  preconditions: Skill["preconditions"],
): Skill {
  return {
    name,
    description: desc,
    group,
    groups: [group],
    filePath: `/skills/${name}/SKILL.md`,
    baseDir: `/skills/${name}`,
    source: "project",
    body: `Instructions for ${name}`,
    preconditions,
    preconditionStatus: "verified",
    frontmatter: {
      name,
      description: desc,
      allowedTools: [],
      disableModelInvocation: false,
      hasForkContext: false,
      group,
      groups: [group],
      preconditions,
      preconditionStatus: "verified",
      raw: {},
    },
  };
}

async function main(): Promise<void> {
  console.log("==========================================================================");
  console.log(" 🧪 Test Suite: End-to-End Scientific Gating Pipeline");
  console.log("==========================================================================\n");

  // Setup sample scientific skills library
  const sampleSkills: Skill[] = [
    createSkill("diffdock", "Diffusion blind/pocket generative docking", "docking", {
      contract_version: "1.0",
      category: "docking",
      accepts: {
        ligand: ["smiles_2d", "sdf_3d"],
        receptor: ["pdb_experimental", "pdb_predicted"],
      },
      search_scope: ["blind", "pocket_targeted"],
      excludes: { binding_mode: ["covalent"] },
    }),
    createSkill("autodock_vina", "Empirical force-field pocket docking", "docking", {
      contract_version: "1.0",
      category: "docking",
      accepts: {
        ligand: ["pdbqt"],
        receptor: ["pdbqt", "pdb_experimental"],
      },
      search_scope: ["pocket_targeted"],
      requires_state: ["pocket_defined", "charges_assigned"],
      excludes: { binding_mode: ["covalent"] },
    }),
    createSkill("gnina", "CNN deep learning pocket docking", "docking", {
      contract_version: "1.0",
      category: "docking",
      accepts: {
        ligand: ["sdf_3d", "mol2"],
        receptor: ["pdb_experimental", "pdb_predicted"],
      },
      search_scope: ["pocket_targeted"],
      requires_state: ["pocket_defined"],
      excludes: { binding_mode: ["covalent"] },
    }),
    createSkill(
      "covalent_dock",
      "Dedicated covalent linkage docking to reactive residues",
      "docking",
      {
        contract_version: "1.0",
        category: "docking",
        accepts: {
          ligand: ["sdf_3d", "pdbqt"],
          receptor: ["pdb_experimental"],
        },
        search_scope: ["pocket_targeted"],
        requires_state: ["pocket_defined", "reactive_residue_specified"],
        excludes: { binding_mode: ["noncovalent"] },
      },
    ),
    createSkill("fpocket", "Voronoi tessellation pocket detection", "pocket_finding", {
      contract_version: "1.0",
      category: "pocket_finding",
      accepts: {
        receptor: ["pdb_experimental", "pdb_predicted"],
      },
      search_scope: ["blind"],
    }),
    createSkill("mm_gbsa_rescore", "Endpoint MM-GBSA binding free energy", "affinity_scoring", {
      contract_version: "1.0",
      category: "affinity_scoring",
      accepts: {
        ligand: ["sdf_3d"],
        receptor: ["pdb_experimental"],
      },
      requires_state: ["pocket_defined"],
      excludes: { binding_mode: ["covalent"] },
    }),
  ];

  setSkills(sampleSkills);

  // ─── Step 1: Initial Turn (Raw 2D SMILES + Experimental PDB) ────────────
  console.log("[Step 1] Initial Turn: User provides 2D SMILES and Experimental PDB");
  const stateTurn1: SessionScientificState = {
    artifacts: new Map([
      ["ligand_01", { id: "ligand_01", kind: "ligand", format: "smiles_2d", rotatableBonds: 5 }],
      [
        "receptor_01",
        {
          id: "receptor_01",
          kind: "receptor",
          format: "pdb_experimental",
          tags: { provenance: "experimental" },
          atomCount: 3500,
        },
      ],
    ]),
    activeLigand: { id: "ligand_01", kind: "ligand", format: "smiles_2d", rotatableBonds: 5 },
    activeReceptor: {
      id: "receptor_01",
      kind: "receptor",
      format: "pdb_experimental",
      tags: { provenance: "experimental" },
      atomCount: 3500,
    },
    bindingMode: "noncovalent",
    searchScope: "blind",
    pipelineStates: new Set(),
  };

  const gatedTurn1 = getGatedSkills(["docking", "pocket_finding"], stateTurn1);
  const activeNames1 = gatedTurn1.skills.map((s) => s.name);
  console.log(`  ➔ Valid Tools Injected: [${activeNames1.join(", ")}]`);

  assert(activeNames1.includes("diffdock"), "DiffDock is valid for 2D SMILES blind docking");
  assert(activeNames1.includes("fpocket"), "Fpocket is valid for pocket detection");
  assert(
    !activeNames1.includes("autodock_vina"),
    "Vina is blocked (lacks PDBQT format + pocket definition)",
  );
  assert(!activeNames1.includes("gnina"), "GNINA is blocked (lacks 3D SDF + pocket definition)");
  assert(!activeNames1.includes("covalent_dock"), "CovalentDock is blocked (task is non-covalent)");

  // ─── Step 2: 3D Conformation & Pocket Box Defined ───────────────────────
  console.log("\n[Step 2] Intermediate Turn: Conformer generated (sdf_3d) and pocket box defined");
  const stateTurn2: SessionScientificState = {
    ...stateTurn1,
    activeLigand: { id: "ligand_01_3d", kind: "ligand", format: "sdf_3d", rotatableBonds: 5 },
    searchScope: "pocket_targeted",
    taskCategory: "docking",
    pipelineStates: new Set(["pocket_defined", "charges_assigned"]),
  };

  const gatedTurn2 = getGatedSkills(["docking"], stateTurn2);
  const activeNames2 = gatedTurn2.skills.map((s) => s.name);
  console.log(`  ➔ Valid Tools Injected: [${activeNames2.join(", ")}]`);

  assert(
    activeNames2.includes("gnina"),
    "GNINA is now dynamically activated (3D SDF + pocket defined)",
  );
  assert(activeNames2.includes("diffdock"), "DiffDock remains valid for targeted docking");
  assert(!activeNames2.includes("covalent_dock"), "CovalentDock still blocked (noncovalent mode)");
  assert(!activeNames2.includes("autodock_vina"), "Vina still blocked (needs PDBQT format)");

  // ─── Step 3: SkillSearch with Audit Channel Inspection ──────────────────
  console.log("\n[Step 3] Active Exploration: SkillSearch with showGated: true");
  const mockContext: ToolContext = {
    cwd: process.cwd(),
    sessionId: "pipeline-session-test",
  };

  const searchRes = await skillSearchTool.call({ query: "covalent", showGated: true }, mockContext);
  const searchOutput = toolResultText(searchRes.content);
  console.log(
    "  SkillSearch Output:\n" +
      searchOutput
        .split("\n")
        .map((l) => "    " + l)
        .join("\n"),
  );

  assert(searchOutput.includes("covalent_dock"), "SkillSearch discovers covalent_dock");
  assert(searchOutput.includes("Audit Channel"), "Audit Channel output is included");
  assert(
    searchOutput.includes("Binding mode violation") ||
      searchOutput.includes("Pipeline prerequisite missing"),
    "Audit Channel explicitly displays causal rejection reasons",
  );

  console.log("\n==========================================================================");
  console.log(" ✅ End-to-End Scientific Gating Pipeline Test PASSED 100%!");
  console.log("==========================================================================\n");
}

test("scientific gating pipeline", async () => {
  await main();
});
