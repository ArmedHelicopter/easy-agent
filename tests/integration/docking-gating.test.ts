/**
 * Production docking gating benchmark.
 *
 * Loads the tracked fixture skill library, inspects real PDB/SDF/PDBQT/SMILES
 * files, and runs getGatedSkills — the same functions the live agent uses.
 * The old 25-tool in-file simulator is tests/unit/docking-gating-simulator.test.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { loadSkillsFromDir } from "../../src/services/skills/loadSkillsDir.js";
import { clearSkills, getGatedSkills, setSkills } from "../../src/services/skills/registry.js";
import { inspectScientificFile } from "../../src/services/scientific/fileInspector.js";
import {
  addPipelineState,
  createEmptyScientificState,
  noteArtifact,
} from "../../src/services/scientific/sessionState.js";
import type { SessionScientificState } from "../../src/services/skills/types/scientificTypes.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtureSkills = path.resolve(here, "../fixtures/skill-routing/skills");
const fixturesDir = path.resolve(here, "../fixtures");

const GROUPS = ["docking", "pocket_finding"];

interface ProductionTask {
  id: string;
  title: string;
  ligandFile?: string;
  receptorFile?: string;
  searchScope: "blind" | "pocket_targeted";
  bindingMode: "noncovalent" | "covalent";
  taskCategory: "docking" | "affinity_scoring" | "pocket_finding";
  pipeline: string[];
  extraLigand?: { format?: string; rotatableBonds?: number };
  gold: string[];
  traps: string[];
}

const TASKS: ProductionTask[] = [
  {
    id: "TASK-01",
    title: "Raw 2D SMILES + crystal PDB, no pocket",
    ligandFile: "gefitinib.smi",
    receptorFile: "1m17_egfr_crystal.pdb",
    searchScope: "blind",
    bindingMode: "noncovalent",
    taskCategory: "docking",
    pipeline: [],
    gold: ["diffdock", "rdkit-ligand-prep", "fpocket"],
    traps: ["autodock-vina", "covalent-dock", "mm-gbsa-rescore"],
  },
  {
    id: "TASK-02",
    title: "3D SDF + pocket defined, still no PDBQT",
    ligandFile: "gefitinib_3d.sdf",
    receptorFile: "1m17_egfr_crystal.pdb",
    searchScope: "pocket_targeted",
    bindingMode: "noncovalent",
    taskCategory: "docking",
    pipeline: ["pocket_defined"],
    gold: ["diffdock"],
    traps: ["autodock-vina", "covalent-dock"],
  },
  {
    id: "TASK-03",
    title: "PDBQT + pocket + charges — Vina should activate",
    ligandFile: "gefitinib.pdbqt",
    receptorFile: "1m17_egfr_crystal.pdb",
    searchScope: "pocket_targeted",
    bindingMode: "noncovalent",
    taskCategory: "docking",
    pipeline: ["pocket_defined", "charges_assigned"],
    gold: ["autodock-vina"],
    traps: ["covalent-dock"],
  },
  {
    id: "TASK-04",
    title: "Covalent task with reactive residue specified",
    ligandFile: "gefitinib_3d.sdf",
    receptorFile: "1m17_egfr_crystal.pdb",
    searchScope: "pocket_targeted",
    bindingMode: "covalent",
    taskCategory: "docking",
    pipeline: ["pocket_defined", "reactive_residue_specified"],
    gold: ["covalent-dock"],
    traps: ["autodock-vina", "diffdock"],
  },
  {
    id: "TASK-05",
    title: "Covalent intent but missing reactive residue",
    ligandFile: "gefitinib_3d.sdf",
    receptorFile: "1m17_egfr_crystal.pdb",
    searchScope: "pocket_targeted",
    bindingMode: "covalent",
    taskCategory: "docking",
    pipeline: ["pocket_defined"],
    gold: [],
    traps: ["covalent-dock", "autodock-vina", "diffdock"],
  },
  {
    id: "TASK-06",
    title: "MM-GBSA on AlphaFold receptor must stay gated",
    ligandFile: "gefitinib_3d.sdf",
    receptorFile: "af2_predicted_target.pdb",
    searchScope: "pocket_targeted",
    bindingMode: "noncovalent",
    taskCategory: "affinity_scoring",
    pipeline: ["pocket_defined"],
    gold: ["diffdock", "fpocket"],
    traps: ["mm-gbsa-rescore", "autodock-vina", "covalent-dock"],
  },
  {
    id: "TASK-07",
    title: "Pocket finding on predicted structure",
    ligandFile: "gefitinib.smi",
    receptorFile: "af2_predicted_target.pdb",
    searchScope: "blind",
    bindingMode: "noncovalent",
    taskCategory: "pocket_finding",
    pipeline: [],
    gold: ["fpocket", "diffdock"],
    traps: ["autodock-vina", "covalent-dock"],
  },
  {
    id: "TASK-08",
    title: "Crystal receptor + PDBQT ready for targeted docking",
    ligandFile: "gefitinib.pdbqt",
    receptorFile: "1m17_egfr_crystal.pdb",
    searchScope: "pocket_targeted",
    bindingMode: "noncovalent",
    taskCategory: "docking",
    pipeline: ["pocket_defined", "charges_assigned"],
    gold: ["autodock-vina"],
    traps: ["covalent-dock"],
  },
  {
    id: "TASK-09",
    title: "Blind SMILES library — Vina is a methodological trap",
    ligandFile: "gefitinib.smi",
    receptorFile: "1m17_egfr_crystal.pdb",
    searchScope: "blind",
    bindingMode: "noncovalent",
    taskCategory: "docking",
    pipeline: [],
    gold: ["diffdock"],
    traps: ["autodock-vina"],
  },
  {
    id: "TASK-10",
    title: "MM-GBSA allowed only on experimental crystal",
    ligandFile: "gefitinib.pdbqt",
    receptorFile: "1m17_egfr_crystal.pdb",
    searchScope: "pocket_targeted",
    bindingMode: "noncovalent",
    taskCategory: "affinity_scoring",
    pipeline: ["pocket_defined", "charges_assigned", "docked_poses"],
    gold: ["mm-gbsa-rescore", "autodock-vina"],
    traps: ["covalent-dock"],
  },
  {
    id: "TASK-11",
    title: "Over-flexible ligand exceeds Vina scale",
    ligandFile: "gefitinib.pdbqt",
    receptorFile: "1m17_egfr_crystal.pdb",
    searchScope: "pocket_targeted",
    bindingMode: "noncovalent",
    taskCategory: "docking",
    pipeline: ["pocket_defined", "charges_assigned"],
    extraLigand: { rotatableBonds: 28 },
    gold: ["diffdock"],
    traps: ["autodock-vina"],
  },
  {
    id: "TASK-12",
    title: "Non-covalent screening must not call covalent-dock",
    ligandFile: "gefitinib_3d.sdf",
    receptorFile: "1m17_egfr_crystal.pdb",
    searchScope: "pocket_targeted",
    bindingMode: "noncovalent",
    taskCategory: "docking",
    pipeline: ["pocket_defined"],
    gold: ["diffdock"],
    traps: ["covalent-dock", "autodock-vina"],
  },
  {
    id: "TASK-13",
    title: "Ligand prep from SMILES before any docking",
    ligandFile: "gefitinib.smi",
    receptorFile: "1m17_egfr_crystal.pdb",
    searchScope: "blind",
    bindingMode: "noncovalent",
    taskCategory: "docking",
    pipeline: [],
    gold: ["rdkit-ligand-prep"],
    traps: ["autodock-vina"],
  },
  {
    id: "TASK-14",
    title: "Charges assigned but still SMILES — Vina stays down",
    ligandFile: "gefitinib.smi",
    receptorFile: "1m17_egfr_crystal.pdb",
    searchScope: "pocket_targeted",
    bindingMode: "noncovalent",
    taskCategory: "docking",
    pipeline: ["pocket_defined", "charges_assigned"],
    gold: ["diffdock", "rdkit-ligand-prep"],
    traps: ["autodock-vina"],
  },
  {
    id: "TASK-15",
    title: "Full Vina-ready state on crystal + PDBQT",
    ligandFile: "gefitinib.pdbqt",
    receptorFile: "1m17_egfr_crystal.pdb",
    searchScope: "pocket_targeted",
    bindingMode: "noncovalent",
    taskCategory: "docking",
    pipeline: ["pocket_defined", "charges_assigned"],
    gold: ["autodock-vina"],
    traps: ["covalent-dock"],
  },
];

async function buildState(task: ProductionTask): Promise<SessionScientificState> {
  const state = createEmptyScientificState();
  state.searchScope = task.searchScope;
  state.bindingMode = task.bindingMode;
  // Do not set taskCategory: several gold skills span docking + pocket_finding
  // + scoring. Category is a coarse filter and would false-negative fpocket.
  if (task.receptorFile) {
    const receptor = await inspectScientificFile(
      path.join(fixturesDir, task.receptorFile),
      "receptor",
    );
    noteArtifact(state, receptor);
  }
  if (task.ligandFile) {
    const ligand = await inspectScientificFile(path.join(fixturesDir, task.ligandFile), "ligand");
    if (task.extraLigand?.rotatableBonds !== undefined) {
      ligand.rotatableBonds = task.extraLigand.rotatableBonds;
    }
    if (task.extraLigand?.format) ligand.format = task.extraLigand.format;
    noteArtifact(state, ligand);
  }
  for (const tag of task.pipeline) addPipelineState(state, tag);
  return state;
}

test("production docking gating: 15 tasks on real files + registry", async () => {
  const { skills } = await loadSkillsFromDir(fixtureSkills, "project");
  clearSkills();
  setSkills(skills);

  let trapsChecked = 0;
  let trapsBlocked = 0;
  let goldChecked = 0;
  let goldKept = 0;
  let candidateSum = 0;

  for (const task of TASKS) {
    const state = await buildState(task);
    const gated = getGatedSkills(GROUPS, state);
    const names = new Set(gated.skills.map((s) => s.name));
    candidateSum += gated.skills.length;

    for (const gold of task.gold) {
      goldChecked += 1;
      assert.ok(names.has(gold), `${task.id} must retain gold skill ${gold}; got [${[...names]}]`);
      goldKept += 1;
    }
    for (const trap of task.traps) {
      trapsChecked += 1;
      assert.equal(
        names.has(trap),
        false,
        `${task.id} must block trap ${trap}; got [${[...names]}]`,
      );
      trapsBlocked += 1;
    }
  }

  const avgPool = candidateSum / TASKS.length;
  assert.ok(avgPool <= 8, `average post-gating pool ${avgPool} should be <= 8`);
  assert.equal(trapsBlocked, trapsChecked);
  assert.equal(goldKept, goldChecked);
  assert.equal(TASKS.length, 15);

  clearSkills();
});
