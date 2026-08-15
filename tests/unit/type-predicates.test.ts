#!/usr/bin/env tsx
/**
 * Unit Test Suite for Scientific Precondition Type Predicates.
 *
 * Tests all 5 predicate types:
 * 1. `accepts` (set membership / format mismatch)
 * 2. `scale` (interval containment, soft boundaries vs hard limits)
 * 3. `requires_tag` (provenance & metadata tags)
 * 4. `requires_state` (accumulated pipeline side effects)
 * 5. `excludes` (negative hard constraints)
 * 6. `unverified` vs `none` vs `verified` handling
 */

import { test } from "node:test";
import { evaluateSkillPreconditions } from "../../src/services/skills/typeChecker.js";
import type { Skill } from "../../src/types/types.js";
import type { SessionScientificState } from "../../src/services/skills/types/scientificTypes.js";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`  ❌ FAIL: ${message}`);
    throw new Error("test assertion failed");
  }
  console.log(`  ✓ ${message}`);
}

function createDummySkill(
  name: string,
  preconditions: Skill["preconditions"],
  status: Skill["preconditionStatus"] = "verified",
): Skill {
  return {
    name,
    description: `Test skill ${name}`,
    filePath: `/test/${name}/SKILL.md`,
    baseDir: `/test/${name}`,
    source: "project",
    body: "echo test",
    preconditions,
    preconditionStatus: status,
    frontmatter: {
      name,
      allowedTools: [],
      disableModelInvocation: false,
      hasForkContext: false,
      preconditions,
      preconditionStatus: status,
      raw: {},
    },
  };
}

async function runTests(): Promise<void> {
  console.log("===============================================================");
  console.log(" 🧪 Test Suite: Scientific Precondition Type Predicates");
  console.log("===============================================================\n");

  // ─── Test 1: Unverified & None Status Handling ──────────────────────
  console.log("[1] Testing Unverified & None Precondition Status Handling");
  const unverifiedSkill = createDummySkill("unverified-tool", undefined, "unverified");
  const emptySkill = createDummySkill("unconstrained-tool", {}, "none");

  const emptyState: SessionScientificState = {
    artifacts: new Map(),
    pipelineStates: new Set(),
  };

  const resUnverified = evaluateSkillPreconditions(unverifiedSkill, emptyState);
  assert(resUnverified.isValid === true, "Unverified skill is not blocked");
  assert(resUnverified.status === "unverified", "Unverified skill status is correctly flagged");
  assert(resUnverified.softWarnings.length > 0, "Unverified skill has explanatory warning");

  const resNone = evaluateSkillPreconditions(emptySkill, emptyState);
  assert(resNone.isValid === true, "Unconstrained (none) skill is valid");
  assert(resNone.status === "valid", "Unconstrained skill status is valid");
  assert(resNone.softWarnings.length === 0, "Unconstrained skill has no warnings");

  // ─── Test 2: 'accepts' Predicate (Format Membership) ────────────────
  console.log("\n[2] Testing 'accepts' Modality & Format Predicates");
  const vinaSkill = createDummySkill("vina", {
    contract_version: "1.0",
    category: "docking",
    accepts: {
      ligand: ["pdbqt"],
      receptor: ["pdbqt", "pdb_experimental"],
    },
  });

  const stateWithSmiles: SessionScientificState = {
    artifacts: new Map(),
    activeLigand: { id: "lig1", kind: "ligand", format: "smiles_2d" },
    activeReceptor: { id: "rec1", kind: "receptor", format: "pdb_experimental" },
    pipelineStates: new Set(),
  };

  const resVinaSmiles = evaluateSkillPreconditions(vinaSkill, stateWithSmiles);
  assert(resVinaSmiles.isValid === false, "Vina rejects 2D SMILES ligand format");
  assert(
    resVinaSmiles.rejectionReasons.some((r) => r.includes("Ligand format mismatch")),
    "Rejection reason explicitly mentions ligand format mismatch",
  );

  const stateWithPdbqt: SessionScientificState = {
    artifacts: new Map(),
    activeLigand: { id: "lig1", kind: "ligand", format: "pdbqt" },
    activeReceptor: { id: "rec1", kind: "receptor", format: "pdb_experimental" },
    pipelineStates: new Set(),
  };
  const resVinaPdbqt = evaluateSkillPreconditions(vinaSkill, stateWithPdbqt);
  assert(resVinaPdbqt.isValid === true, "Vina accepts PDBQT ligand + PDB experimental receptor");

  // ─── Test 3: 'scale' Predicate (Soft Boundaries vs Hard Limits) ─────
  console.log("\n[3] Testing 'scale' Predicates with Soft & Hard Boundaries");
  const scaleSkill = createDummySkill("medium-scale-tool", {
    contract_version: "1.0",
    scale: {
      rotatable_bonds: { min: 2, max: 20, soft_max: 30, unit: "count" },
    },
  });

  // Case A: Within normal max (10 rotatable bonds)
  const stateNormalScale: SessionScientificState = {
    artifacts: new Map(),
    activeLigand: { id: "l1", kind: "ligand", format: "sdf_3d", rotatableBonds: 10 },
    pipelineStates: new Set(),
  };
  const resNormalScale = evaluateSkillPreconditions(scaleSkill, stateNormalScale);
  assert(resNormalScale.isValid === true, "Scale within normal limit passes");
  assert(resNormalScale.softWarnings.length === 0, "No warnings for normal scale");

  // Case B: In soft max range (25 rotatable bonds, between 20 and 30)
  const stateSoftScale: SessionScientificState = {
    artifacts: new Map(),
    activeLigand: { id: "l1", kind: "ligand", format: "sdf_3d", rotatableBonds: 25 },
    pipelineStates: new Set(),
  };
  const resSoftScale = evaluateSkillPreconditions(scaleSkill, stateSoftScale);
  assert(resSoftScale.isValid === true, "Scale within soft boundary still passes");
  assert(
    resSoftScale.softWarnings.some((w) => w.includes("soft boundary range")),
    "Soft boundary warning emitted",
  );

  // Case C: Exceeding hard max (35 rotatable bonds > 30)
  const stateOverScale: SessionScientificState = {
    artifacts: new Map(),
    activeLigand: { id: "l1", kind: "ligand", format: "sdf_3d", rotatableBonds: 35 },
    pipelineStates: new Set(),
  };
  const resOverScale = evaluateSkillPreconditions(scaleSkill, stateOverScale);
  assert(resOverScale.isValid === false, "Scale exceeding hard limit is rejected");
  assert(
    resOverScale.rejectionReasons.some((r) => r.includes("Scale limit exceeded")),
    "Rejection mentions scale limit",
  );

  // ─── Test 4: 'requires_tag' Predicate (Provenance / Crystal vs AF2) ─
  console.log("\n[4] Testing 'requires_tag' Provenance Tag Predicates");
  const crystalOnlyTool = createDummySkill("crystal-only-tool", {
    contract_version: "1.0",
    requires_tag: {
      receptor: {
        provenance: ["experimental"],
      },
    },
  });

  const stateAF2: SessionScientificState = {
    artifacts: new Map(),
    activeReceptor: {
      id: "af2_rec",
      kind: "receptor",
      format: "pdb_predicted",
      tags: { provenance: "predicted" },
    },
    pipelineStates: new Set(),
  };

  const resAF2 = evaluateSkillPreconditions(crystalOnlyTool, stateAF2);
  assert(resAF2.isValid === false, "Crystal-only tool rejects AF2 predicted structure");
  assert(
    resAF2.rejectionReasons.some((r) => r.includes("Receptor tag mismatch on 'provenance'")),
    "Explicit tag mismatch rejection reason given",
  );

  const stateCrystal: SessionScientificState = {
    artifacts: new Map(),
    activeReceptor: {
      id: "cryst_rec",
      kind: "receptor",
      format: "pdb_experimental",
      tags: { provenance: "experimental" },
    },
    pipelineStates: new Set(),
  };
  const resCrystal = evaluateSkillPreconditions(crystalOnlyTool, stateCrystal);
  assert(resCrystal.isValid === true, "Crystal-only tool accepts experimental structure");

  // ─── Test 5: 'requires_state' Predicate (Pipeline Side Effects) ─────
  console.log("\n[5] Testing 'requires_state' Accumulated Pipeline State Predicates");
  const stateDepTool = createDummySkill("pocket-docking-tool", {
    contract_version: "1.0",
    requires_state: ["pocket_defined", "charges_assigned"],
  });

  const stateNoPocket: SessionScientificState = {
    artifacts: new Map(),
    pipelineStates: new Set(["charges_assigned"]),
  };
  const resNoPocket = evaluateSkillPreconditions(stateDepTool, stateNoPocket);
  assert(resNoPocket.isValid === false, "Tool requiring pocket_defined is blocked when missing");
  assert(
    resNoPocket.rejectionReasons.some((r) => r.includes("pocket_defined")),
    "Missing state operation identified in rejection reasons",
  );

  const stateWithPocket: SessionScientificState = {
    artifacts: new Map(),
    pipelineStates: new Set(["pocket_defined", "charges_assigned"]),
  };
  const resWithPocket = evaluateSkillPreconditions(stateDepTool, stateWithPocket);
  assert(resWithPocket.isValid === true, "Tool passes when all required states are satisfied");

  // ─── Test 6: 'excludes' Predicate (Negative Constraints) ────────────
  console.log("\n[6] Testing 'excludes' Negative Constraints");
  const noncovalentTool = createDummySkill("noncovalent-tool", {
    contract_version: "1.0",
    excludes: {
      binding_mode: ["covalent"],
    },
  });

  const stateCovalent: SessionScientificState = {
    artifacts: new Map(),
    bindingMode: "covalent",
    pipelineStates: new Set(),
  };
  const resCovalent = evaluateSkillPreconditions(noncovalentTool, stateCovalent);
  assert(resCovalent.isValid === false, "Tool with excludes: [covalent] rejects covalent task");
  assert(
    resCovalent.rejectionReasons.some((r) => r.includes("Binding mode violation")),
    "Rejection mentions binding mode violation",
  );

  console.log("\n===============================================================");
  console.log(" ✅ All 6 Precondition Predicate Categories PASSED 100%!");
  console.log("===============================================================\n");
}

test("type predicates", async () => {
  await runTests();
});
