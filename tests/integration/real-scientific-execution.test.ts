#!/usr/bin/env tsx
/**
 * Test Real Scientific Execution & File Ingestion Pipeline.
 *
 * Verifies that:
 * 1. `inspectScientificFile` parses real physical PDB, SDF, PDBQT, and SMILES files from disk.
 * 2. Real physical metadata (resolution, AlphaFold tag, metal cofactors, rotatable bonds, charges)
 *    are accurately extracted without manual mock data.
 * 3. Preconditions in real SKILL.md files in `.easy-agent/skills/` are dynamically loaded and evaluated.
 * 4. The type-gating engine correctly filters real tools based on actual file inspection.
 */

import { test } from "node:test";
import * as path from "node:path";
import { inspectScientificFile } from "../../src/services/scientific/fileInspector.js";
import { bootstrapSkills } from "../../src/services/skills/bootstrap.js";
import { getGatedSkills, getSkillsByGroups } from "../../src/services/skills/registry.js";
import {
  addPipelineState,
  createEmptyScientificState,
  noteArtifact,
} from "../../src/services/scientific/sessionState.js";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`  ❌ FAIL: ${message}`);
    throw new Error("test assertion failed");
  }
  console.log(`  ✓ ${message}`);
}

async function main(): Promise<void> {
  console.log("==========================================================================");
  console.log(" 🧪 Test Suite: Real Scientific File Ingestion & Gating Execution");
  console.log("==========================================================================\n");

  const fixturesDir = path.resolve(process.cwd(), "tests/fixtures");
  const crystalPdbPath = path.join(fixturesDir, "1m17_egfr_crystal.pdb");
  const af2PdbPath = path.join(fixturesDir, "af2_predicted_target.pdb");
  const smilesPath = path.join(fixturesDir, "gefitinib.smi");
  const sdf3dPath = path.join(fixturesDir, "gefitinib_3d.sdf");
  const pdbqtPath = path.join(fixturesDir, "gefitinib.pdbqt");

  // ─── Step 1: Real Disk File Ingestion ─────────────────────────────────
  console.log("[1] Ingesting & Parsing Real Physical Scientific Files from Disk");

  const crystalReceptor = await inspectScientificFile(crystalPdbPath, "receptor");
  console.log(`  ➔ Ingested Crystal PDB:`, crystalReceptor.summary);
  assert(
    crystalReceptor.format === "pdb_experimental",
    "Crystal structure identified as pdb_experimental",
  );
  assert(crystalReceptor.tags?.provenance === "experimental", "Provenance tag is 'experimental'");
  assert(
    crystalReceptor.tags?.resolution === 2.6,
    "Exact X-ray resolution 2.60 Å parsed from REMARK 2",
  );
  assert(
    crystalReceptor.tags?.has_metal_cofactors === true,
    "Identified Mg2+ metal cofactor in HETATM",
  );

  const af2Receptor = await inspectScientificFile(af2PdbPath, "receptor");
  console.log(`  ➔ Ingested AF2 PDB:`, af2Receptor.summary);
  assert(af2Receptor.format === "pdb_predicted", "AlphaFold model identified as pdb_predicted");
  assert(af2Receptor.tags?.provenance === "predicted", "Provenance tag is 'predicted'");

  const smilesLigand = await inspectScientificFile(smilesPath, "ligand");
  console.log(`  ➔ Ingested SMILES Ligand:`, smilesLigand.summary);
  assert(smilesLigand.format === "smiles_2d", "SMILES identified as smiles_2d");
  assert(
    smilesLigand.atomCount !== undefined && smilesLigand.atomCount > 15,
    "Heavy atom count calculated",
  );

  const sdfLigand = await inspectScientificFile(sdf3dPath, "ligand");
  console.log(`  ➔ Ingested 3D SDF Ligand:`, sdfLigand.summary);
  assert(sdfLigand.format === "sdf_3d", "SDF with 3D coordinates identified as sdf_3d");
  assert(sdfLigand.tags?.is_3d === true, "is_3d flag is true");

  const pdbqtLigand = await inspectScientificFile(pdbqtPath, "ligand");
  console.log(`  ➔ Ingested PDBQT Ligand:`, pdbqtLigand.summary);
  assert(pdbqtLigand.format === "pdbqt", "AutoDock PDBQT format detected");
  assert(pdbqtLigand.rotatableBonds === 2, "2 rotatable bonds parsed from BRANCH records");
  assert(pdbqtLigand.tags?.has_gasteiger_charges === true, "Gasteiger partial charges detected");

  // ─── Step 2: Bootstrap Real Skills from .easy-agent/skills ────────────
  console.log("\n[2] Loading Real Skill Definitions from .easy-agent/skills/");
  const bootstrapRes = await bootstrapSkills(process.cwd());
  console.log(`  ➔ Loaded ${bootstrapRes.skillCount} skills from disk.`);

  const dockingSkills = getSkillsByGroups(["docking"]);
  console.log(
    `  ➔ Available skills in 'docking' group:`,
    dockingSkills.map((s) => s.name),
  );
  assert(
    dockingSkills.some((s) => s.name === "diffdock"),
    "diffdock loaded",
  );
  assert(
    dockingSkills.some((s) => s.name === "autodock-vina"),
    "autodock-vina loaded",
  );
  assert(
    dockingSkills.some((s) => s.name === "rdkit-ligand-prep"),
    "rdkit-ligand-prep loaded",
  );
  assert(
    dockingSkills.some((s) => s.name === "fpocket"),
    "fpocket loaded",
  );

  // ─── Step 3: Turn 1 (Raw Crystal PDB + 2D SMILES) ─────────────────────
  console.log("\n[3] Turn 1 Dynamic Gating: Raw Crystal PDB + 2D SMILES (Blind Search)");
  const sessionTurn1 = createEmptyScientificState();
  noteArtifact(sessionTurn1, crystalReceptor);
  noteArtifact(sessionTurn1, smilesLigand);
  sessionTurn1.searchScope = "blind";
  sessionTurn1.bindingMode = "noncovalent";

  const gatedTurn1 = getGatedSkills(["docking"], sessionTurn1);
  const activeNames1 = gatedTurn1.skills.map((s) => s.name);
  console.log(`  ➔ Valid Tools Injected: [${activeNames1.join(", ")}]`);

  assert(activeNames1.includes("diffdock"), "DiffDock valid for 2D SMILES blind docking");
  assert(activeNames1.includes("rdkit-ligand-prep"), "RDKit ligand prep valid for 2D SMILES");
  assert(activeNames1.includes("fpocket"), "Fpocket valid for blind pocket finding");
  assert(
    !activeNames1.includes("autodock-vina"),
    "Vina BLOCKED (requires PDBQT format & pocket_defined)",
  );
  assert(!activeNames1.includes("covalent-dock"), "CovalentDock BLOCKED (non-covalent task)");

  // ─── Step 4: Turn 2 (3D Conformation Generated & Pocket Defined) ──────
  console.log("\n[4] Turn 2 Dynamic Gating: 3D SDF Ligand + Pocket Defined");
  const sessionTurn2 = createEmptyScientificState();
  noteArtifact(sessionTurn2, crystalReceptor);
  noteArtifact(sessionTurn2, sdfLigand);
  sessionTurn2.searchScope = "pocket_targeted";
  sessionTurn2.bindingMode = "noncovalent";
  addPipelineState(sessionTurn2, "pocket_defined");

  const gatedTurn2 = getGatedSkills(["docking"], sessionTurn2);
  const activeNames2 = gatedTurn2.skills.map((s) => s.name);
  console.log(`  ➔ Valid Tools Injected: [${activeNames2.join(", ")}]`);

  assert(activeNames2.includes("diffdock"), "DiffDock remains valid for 3D targeted docking");
  assert(
    !activeNames2.includes("autodock-vina"),
    "Vina still BLOCKED (needs PDBQT format & charges)",
  );

  // ─── Step 5: Turn 3 (PDBQT Converted with Charges & Pocket Box) ───────
  console.log("\n[5] Turn 3 Dynamic Gating: Full PDBQT Format with Pocket Defined");
  const sessionTurn3 = createEmptyScientificState();
  noteArtifact(sessionTurn3, crystalReceptor);
  noteArtifact(sessionTurn3, pdbqtLigand);
  sessionTurn3.searchScope = "pocket_targeted";
  sessionTurn3.bindingMode = "noncovalent";
  addPipelineState(sessionTurn3, "pocket_defined");
  addPipelineState(sessionTurn3, "charges_assigned");

  const gatedTurn3 = getGatedSkills(["docking"], sessionTurn3);
  const activeNames3 = gatedTurn3.skills.map((s) => s.name);
  console.log(`  ➔ Valid Tools Injected: [${activeNames3.join(", ")}]`);

  assert(
    activeNames3.includes("autodock-vina"),
    "AutoDock Vina ACTIVATED (PDBQT + charges + pocket satisfied)",
  );

  // ─── Step 6: Turn 4 (AlphaFold Predicted Model Gating) ────────────────
  console.log("\n[6] Turn 4 Dynamic Gating: AlphaFold Predicted Receptor Target");
  const sessionTurn4 = createEmptyScientificState();
  noteArtifact(sessionTurn4, af2Receptor);
  noteArtifact(sessionTurn4, sdfLigand);
  sessionTurn4.searchScope = "blind";
  sessionTurn4.bindingMode = "noncovalent";

  const gatedTurn4 = getGatedSkills(["docking"], sessionTurn4);
  const activeNames4 = gatedTurn4.skills.map((s) => s.name);
  console.log(`  ➔ Valid Tools Injected: [${activeNames4.join(", ")}]`);

  assert(activeNames4.includes("diffdock"), "DiffDock accepts AlphaFold predicted structures");
  assert(
    activeNames4.includes("fpocket"),
    "Fpocket accepts AlphaFold structures for pocket detection",
  );
  assert(
    !activeNames4.includes("mm-gbsa-rescore"),
    "MM-GBSA rescoring BLOCKED (requires experimental crystal PDB)",
  );
  assert(!activeNames4.includes("autodock-vina"), "Vina BLOCKED on raw AF2 without pocket & PDBQT");

  console.log("\n==========================================================================");
  console.log(" ✅ Real Scientific File Ingestion & Gating Pipeline PASSED 100%!");
  console.log("==========================================================================\n");
}

test("real scientific execution", async () => {
  await main();
});
