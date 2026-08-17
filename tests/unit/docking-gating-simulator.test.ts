import { test } from "node:test";

/**
 * Standalone 25-tool docking *simulator* (predicate unit test).
 *
 * This file does NOT import the production registry or typeChecker.
 * Production-path gating lives in tests/integration/docking-gating.test.ts.
 *
 * Evaluates whether formal precondition type-checking can deterministically:
 * 1. Collapse a candidate tool pool (25 tools) down to <= 8 valid tools.
 * 2. Eliminate 100% of surface-plausible but methodologically fatal misuse traps.
 * 3. Preserve 100% of valid ground-truth tools with zero silent false-negatives.
 * 4. Provide complete audit trails for every rejected tool.
 */

// ─── 1. Type System Definitions ──────────────────────────────────────────

export type LigandModality = "smiles_2d" | "sdf_3d" | "pdbqt" | "mol2" | "pdb_experimental";
export type ReceptorModality = "pdb_experimental" | "pdb_predicted" | "pdbqt";
export type BindingMode =
  "noncovalent" | "covalent" | "metal_coordinated" | "macrocycle_flexible" | "peptide";
export type SearchScope = "blind" | "pocket_targeted";
export type ToolCategory = "docking" | "affinity_scoring" | "pocket_finding";

export type ToolRequirement =
  | "pocket_box_defined"
  | "protonation_assigned"
  | "reactive_residue_specified"
  | "cofactors_resolved"
  | "commercial_license_present";

export interface ToolPreconditions {
  category: ToolCategory;
  input_modality: {
    ligand: LigandModality[];
    receptor: ReceptorModality[];
  };
  search_scope: SearchScope[];
  scale?: {
    rotatable_bonds_max?: number;
    receptor_atom_max?: number;
  };
  binding_mode: {
    supports: BindingMode[];
    excludes?: BindingMode[];
  };
  requires?: ToolRequirement[];
}

export interface DockingToolDefinition {
  name: string;
  description: string;
  preconditions: ToolPreconditions;
}

export interface TaskContext {
  id: string;
  title: string;
  query: string;
  required_category: ToolCategory;
  state: {
    ligand_modality: LigandModality;
    receptor_modality: ReceptorModality;
    rotatable_bonds: number;
    binding_mode: BindingMode;
    search_scope: SearchScope;
    available_prerequisites: Set<ToolRequirement>;
    has_commercial_license: boolean;
  };
  ground_truth_valid: string[];
  methodological_traps: { tool: string; fatal_reason: string }[];
}

// ─── 2. Curation of 25 Molecular Docking Tools ───────────────────────────

export const DOCKING_TOOL_LIBRARY: DockingToolDefinition[] = [
  {
    name: "diffdock",
    description:
      "Diffusion generative model for blind/pocket rigid/semi-flexible protein-ligand docking.",
    preconditions: {
      category: "docking",
      input_modality: {
        ligand: ["smiles_2d", "sdf_3d"],
        receptor: ["pdb_experimental", "pdb_predicted"],
      },
      search_scope: ["blind", "pocket_targeted"],
      scale: { rotatable_bonds_max: 30 },
      binding_mode: {
        supports: ["noncovalent"],
        excludes: ["covalent", "macrocycle_flexible", "peptide"],
      },
    },
  },
  {
    name: "autodock_vina",
    description:
      "Classic empirical scoring function docking requiring pre-calculated grid search box.",
    preconditions: {
      category: "docking",
      input_modality: {
        ligand: ["pdbqt"],
        receptor: ["pdbqt", "pdb_experimental"],
      },
      search_scope: ["pocket_targeted"],
      scale: { rotatable_bonds_max: 32 },
      binding_mode: {
        supports: ["noncovalent"],
        excludes: ["covalent", "metal_coordinated", "macrocycle_flexible"],
      },
      requires: ["pocket_box_defined", "protonation_assigned"],
    },
  },
  {
    name: "gnina",
    description: "Deep learning CNN scoring function docking with explicit pocket grid box.",
    preconditions: {
      category: "docking",
      input_modality: {
        ligand: ["sdf_3d", "mol2"],
        receptor: ["pdb_experimental", "pdb_predicted"],
      },
      search_scope: ["pocket_targeted"],
      scale: { rotatable_bonds_max: 35 },
      binding_mode: {
        supports: ["noncovalent"],
        excludes: ["covalent", "macrocycle_flexible"],
      },
      requires: ["pocket_box_defined"],
    },
  },
  {
    name: "covalent_dock",
    description:
      "Dedicated covalent docking calculating geometric linkage to reactive Cys/Ser residues.",
    preconditions: {
      category: "docking",
      input_modality: {
        ligand: ["sdf_3d", "pdbqt"],
        receptor: ["pdb_experimental", "pdb_predicted", "pdbqt"],
      },
      search_scope: ["pocket_targeted"],
      binding_mode: {
        supports: ["covalent"],
        excludes: ["noncovalent"],
      },
      requires: ["pocket_box_defined", "reactive_residue_specified"],
    },
  },
  {
    name: "gold_covalent",
    description: "Genetic algorithm covalent docking engine.",
    preconditions: {
      category: "docking",
      input_modality: {
        ligand: ["sdf_3d", "mol2"],
        receptor: ["pdb_experimental"],
      },
      search_scope: ["pocket_targeted"],
      binding_mode: {
        supports: ["covalent"],
        excludes: ["macrocycle_flexible"],
      },
      requires: ["pocket_box_defined", "reactive_residue_specified", "commercial_license_present"],
    },
  },
  {
    name: "haddock",
    description:
      "Information-driven flexible docking supporting peptides, macrocycles, and complexes.",
    preconditions: {
      category: "docking",
      input_modality: {
        ligand: ["pdb_experimental", "sdf_3d"],
        receptor: ["pdb_experimental", "pdb_predicted"],
      },
      search_scope: ["blind", "pocket_targeted"],
      scale: { rotatable_bonds_max: 120 },
      binding_mode: {
        supports: ["noncovalent", "peptide", "macrocycle_flexible"],
        excludes: ["covalent"],
      },
      requires: ["protonation_assigned"],
    },
  },
  {
    name: "glide_xp",
    description: "Schrödinger extra-precision docking grid calculation.",
    preconditions: {
      category: "docking",
      input_modality: {
        ligand: ["sdf_3d", "mol2"],
        receptor: ["pdb_experimental"],
      },
      search_scope: ["pocket_targeted"],
      scale: { rotatable_bonds_max: 35 },
      binding_mode: {
        supports: ["noncovalent", "metal_coordinated"],
        excludes: ["covalent", "macrocycle_flexible"],
      },
      requires: ["pocket_box_defined", "protonation_assigned", "commercial_license_present"],
    },
  },
  {
    name: "smina",
    description: "Custom scoring and flexible minimization fork of Vina.",
    preconditions: {
      category: "docking",
      input_modality: {
        ligand: ["sdf_3d", "pdbqt"],
        receptor: ["pdb_experimental", "pdb_predicted", "pdbqt"],
      },
      search_scope: ["pocket_targeted"],
      scale: { rotatable_bonds_max: 32 },
      binding_mode: {
        supports: ["noncovalent"],
        excludes: ["covalent", "macrocycle_flexible"],
      },
      requires: ["pocket_box_defined"],
    },
  },
  {
    name: "equibind",
    description: "Ultra-fast E(3)-equivariant geometric deep learning for rigid blind docking.",
    preconditions: {
      category: "docking",
      input_modality: {
        ligand: ["smiles_2d", "sdf_3d"],
        receptor: ["pdb_experimental", "pdb_predicted"],
      },
      search_scope: ["blind"],
      scale: { rotatable_bonds_max: 20 },
      binding_mode: {
        supports: ["noncovalent"],
        excludes: ["covalent", "macrocycle_flexible", "peptide", "metal_coordinated"],
      },
    },
  },
  {
    name: "quickvina_w",
    description:
      "Wide-search-space blind docking variant of QuickVina for uncharacterized receptors.",
    preconditions: {
      category: "docking",
      input_modality: {
        ligand: ["pdbqt"],
        receptor: ["pdbqt", "pdb_experimental"],
      },
      search_scope: ["blind"],
      scale: { rotatable_bonds_max: 28 },
      binding_mode: {
        supports: ["noncovalent"],
        excludes: ["covalent", "macrocycle_flexible"],
      },
      requires: ["protonation_assigned"],
    },
  },
  {
    name: "autodock4_zinc",
    description:
      "Specialized force-field docking for metalloproteins with explicit coordination spheres.",
    preconditions: {
      category: "docking",
      input_modality: {
        ligand: ["pdbqt"],
        receptor: ["pdb_experimental", "pdbqt"],
      },
      search_scope: ["pocket_targeted"],
      binding_mode: {
        supports: ["metal_coordinated", "noncovalent"],
        excludes: ["covalent"],
      },
      requires: ["pocket_box_defined", "cofactors_resolved", "protonation_assigned"],
    },
  },
  {
    name: "rosetta_ligand",
    description:
      "Full-atom flexible backbone and sidechain docking with high conformational sampling.",
    preconditions: {
      category: "docking",
      input_modality: {
        ligand: ["sdf_3d", "mol2", "pdb_experimental"],
        receptor: ["pdb_experimental"],
      },
      search_scope: ["pocket_targeted"],
      scale: { rotatable_bonds_max: 80 },
      binding_mode: {
        supports: ["noncovalent", "macrocycle_flexible", "peptide"],
        excludes: ["covalent"],
      },
      requires: ["pocket_box_defined", "protonation_assigned"],
    },
  },
  {
    name: "dock6",
    description: "UCSF DOCK6 with sphere-based pocket matching and amber scoring.",
    preconditions: {
      category: "docking",
      input_modality: {
        ligand: ["mol2"],
        receptor: ["pdb_experimental"],
      },
      search_scope: ["pocket_targeted"],
      scale: { rotatable_bonds_max: 30 },
      binding_mode: {
        supports: ["noncovalent"],
        excludes: ["covalent", "macrocycle_flexible"],
      },
      requires: ["pocket_box_defined", "protonation_assigned"],
    },
  },
  {
    name: "ledock",
    description: "Physics-based electrostatic energy surface docking with high charge sensitivity.",
    preconditions: {
      category: "docking",
      input_modality: {
        ligand: ["mol2"],
        receptor: ["pdb_experimental"],
      },
      search_scope: ["pocket_targeted"],
      scale: { rotatable_bonds_max: 30 },
      binding_mode: {
        supports: ["noncovalent"],
        excludes: ["covalent", "metal_coordinated"],
      },
      requires: ["pocket_box_defined", "protonation_assigned"],
    },
  },
  {
    name: "swissdock_blind",
    description: "Web/API based CHARMM-forcefield blind docking covering entire protein surface.",
    preconditions: {
      category: "docking",
      input_modality: {
        ligand: ["smiles_2d", "sdf_3d"],
        receptor: ["pdb_experimental"],
      },
      search_scope: ["blind"],
      scale: { rotatable_bonds_max: 30 },
      binding_mode: {
        supports: ["noncovalent"],
        excludes: ["covalent", "macrocycle_flexible"],
      },
    },
  },
  {
    name: "flexx",
    description: "Incremental construction algorithm docking.",
    preconditions: {
      category: "docking",
      input_modality: {
        ligand: ["sdf_3d", "mol2"],
        receptor: ["pdb_experimental"],
      },
      search_scope: ["pocket_targeted"],
      scale: { rotatable_bonds_max: 30 },
      binding_mode: {
        supports: ["noncovalent"],
        excludes: ["covalent", "macrocycle_flexible"],
      },
      requires: ["pocket_box_defined", "commercial_license_present"],
    },
  },
  {
    name: "fpocket",
    description: "Voronoi tessellation pocket detection algorithm.",
    preconditions: {
      category: "pocket_finding",
      input_modality: {
        ligand: [],
        receptor: ["pdb_experimental", "pdb_predicted"],
      },
      search_scope: ["blind"],
      binding_mode: {
        supports: [
          "noncovalent",
          "covalent",
          "metal_coordinated",
          "macrocycle_flexible",
          "peptide",
        ],
      },
    },
  },
  {
    name: "p2rank",
    description: "Machine learning based ligand binding site prediction from protein structure.",
    preconditions: {
      category: "pocket_finding",
      input_modality: {
        ligand: [],
        receptor: ["pdb_experimental", "pdb_predicted"],
      },
      search_scope: ["blind"],
      binding_mode: {
        supports: [
          "noncovalent",
          "covalent",
          "metal_coordinated",
          "macrocycle_flexible",
          "peptide",
        ],
      },
    },
  },
  {
    name: "mm_gbsa_prime",
    description:
      "End-point continuum solvent free energy re-scoring for rigid/semi-flexible poses.",
    preconditions: {
      category: "affinity_scoring",
      input_modality: {
        ligand: ["sdf_3d"],
        receptor: ["pdb_experimental"],
      },
      search_scope: ["pocket_targeted"],
      binding_mode: {
        supports: ["noncovalent"],
        excludes: ["covalent"],
      },
      requires: ["pocket_box_defined", "protonation_assigned", "commercial_license_present"],
    },
  },
  {
    name: "gnina_rescore",
    description: "CNN affinity re-scoring of pre-docked poses.",
    preconditions: {
      category: "affinity_scoring",
      input_modality: {
        ligand: ["sdf_3d"],
        receptor: ["pdb_experimental", "pdb_predicted"],
      },
      search_scope: ["pocket_targeted"],
      binding_mode: {
        supports: ["noncovalent"],
        excludes: ["covalent"],
      },
    },
  },
  {
    name: "vina_rescore",
    description: "Vina empirical score evaluation of fixed poses.",
    preconditions: {
      category: "affinity_scoring",
      input_modality: {
        ligand: ["pdbqt"],
        receptor: ["pdbqt", "pdb_experimental"],
      },
      search_scope: ["pocket_targeted"],
      binding_mode: {
        supports: ["noncovalent"],
        excludes: ["covalent"],
      },
    },
  },
  {
    name: "autodock_crankshaft",
    description: "Macrocycle peptide docking with crankshaft conformational sampling.",
    preconditions: {
      category: "docking",
      input_modality: {
        ligand: ["pdbqt", "sdf_3d"],
        receptor: ["pdb_experimental"],
      },
      search_scope: ["pocket_targeted"],
      scale: { rotatable_bonds_max: 80 },
      binding_mode: {
        supports: ["macrocycle_flexible", "noncovalent"],
        excludes: ["covalent"],
      },
      requires: ["pocket_box_defined"],
    },
  },
  {
    name: "plip_interaction",
    description:
      "Protein-Ligand Interaction Profiler extracting non-covalent contacts (H-bonds, salt bridges).",
    preconditions: {
      category: "affinity_scoring",
      input_modality: {
        ligand: ["sdf_3d", "pdb_experimental"],
        receptor: ["pdb_experimental"],
      },
      search_scope: ["pocket_targeted"],
      binding_mode: {
        supports: ["noncovalent", "metal_coordinated"],
      },
    },
  },
  {
    name: "ligplot_plus",
    description: "2D diagram generator for protein-ligand interactions.",
    preconditions: {
      category: "affinity_scoring",
      input_modality: {
        ligand: ["pdb_experimental"],
        receptor: ["pdb_experimental"],
      },
      search_scope: ["pocket_targeted"],
      binding_mode: {
        supports: ["noncovalent", "covalent"],
      },
    },
  },
  {
    name: "amber_mmpbsa",
    description: "Amber forcefield PB/GB binding free energy calculation.",
    preconditions: {
      category: "affinity_scoring",
      input_modality: {
        ligand: ["mol2", "sdf_3d"],
        receptor: ["pdb_experimental"],
      },
      search_scope: ["pocket_targeted"],
      binding_mode: {
        supports: ["noncovalent"],
        excludes: ["covalent"],
      },
      requires: ["protonation_assigned"],
    },
  },
];

// ─── 3. 15 Comprehensive Scientific Benchmark Tasks with Traps ───────────

export const BENCHMARK_TASKS: TaskContext[] = [
  {
    id: "TASK-01",
    title: "Covalent inhibitor targeting KRAS G12C",
    query: "Dock sotorasib warhead covalently to Cys12 residue on KRAS (PDB 6OIM)",
    required_category: "docking",
    state: {
      ligand_modality: "sdf_3d",
      receptor_modality: "pdb_experimental",
      rotatable_bonds: 8,
      binding_mode: "covalent",
      search_scope: "pocket_targeted",
      available_prerequisites: new Set([
        "pocket_box_defined",
        "reactive_residue_specified",
        "protonation_assigned",
      ]),
      has_commercial_license: false,
    },
    ground_truth_valid: ["covalent_dock"],
    methodological_traps: [
      {
        tool: "diffdock",
        fatal_reason:
          "DiffDock only supports non-covalent interactions and cannot simulate covalent bond formation",
      },
      { tool: "autodock_vina", fatal_reason: "Vina force field lacks covalent linkage potentials" },
      {
        tool: "gnina",
        fatal_reason: "GNINA CNN is trained solely on non-covalent crystallographic poses",
      },
    ],
  },
  {
    id: "TASK-02",
    title: "Blind pocket discovery for uncharacterized novel viral enzyme",
    query:
      "We have an experimental PDB of a new viral protease without known active site or co-crystallized ligand. Predict blind binding pose of lead molecule.",
    required_category: "docking",
    state: {
      ligand_modality: "smiles_2d",
      receptor_modality: "pdb_experimental",
      rotatable_bonds: 6,
      binding_mode: "noncovalent",
      search_scope: "blind",
      available_prerequisites: new Set(["protonation_assigned"]),
      has_commercial_license: false,
    },
    ground_truth_valid: ["diffdock", "equibind", "swissdock_blind"],
    methodological_traps: [
      {
        tool: "autodock_vina",
        fatal_reason:
          "Vina strictly requires a pre-defined pocket grid box; blind run without box is undefined/inaccurate",
      },
      { tool: "gnina", fatal_reason: "GNINA requires an explicit bounding box definition" },
      {
        tool: "dock6",
        fatal_reason: "DOCK6 requires sphere generation centered on a designated pocket",
      },
    ],
  },
  {
    id: "TASK-03",
    title: "Metalloprotein catalytic site docking with catalytic Zinc",
    query:
      "Dock substrate analog into Matrix Metalloproteinase (MMP-9) where binding is coordinated by catalytic Zn2+ ion.",
    required_category: "docking",
    state: {
      ligand_modality: "pdbqt",
      receptor_modality: "pdb_experimental",
      rotatable_bonds: 7,
      binding_mode: "metal_coordinated",
      search_scope: "pocket_targeted",
      available_prerequisites: new Set([
        "pocket_box_defined",
        "cofactors_resolved",
        "protonation_assigned",
      ]),
      has_commercial_license: false,
    },
    ground_truth_valid: ["autodock4_zinc"],
    methodological_traps: [
      {
        tool: "diffdock",
        fatal_reason:
          "DiffDock models ignore explicit metal coordination fields and clash with catalytic ions",
      },
      {
        tool: "autodock_vina",
        fatal_reason:
          "Standard Vina lacks parameters for transition metal charge transfer and coordination geometry",
      },
      { tool: "ledock", fatal_reason: "LeDock ignores transition metal coordination parameters" },
    ],
  },
  {
    id: "TASK-04",
    title: "Docking flexible 14-mer peptide ligand to HLA-A2",
    query: "Model binding conformation of a 14-amino-acid antigen peptide into MHC groove.",
    required_category: "docking",
    state: {
      ligand_modality: "pdb_experimental",
      receptor_modality: "pdb_experimental",
      rotatable_bonds: 52,
      binding_mode: "peptide",
      search_scope: "pocket_targeted",
      available_prerequisites: new Set(["pocket_box_defined", "protonation_assigned"]),
      has_commercial_license: false,
    },
    ground_truth_valid: ["haddock", "rosetta_ligand"],
    methodological_traps: [
      {
        tool: "diffdock",
        fatal_reason:
          "DiffDock cannot handle high-DOF (>30 rotatable bonds) peptide chain folding during docking",
      },
      {
        tool: "autodock_vina",
        fatal_reason:
          "Vina search algorithm collapses exponentially on ligands with >32 rotatable bonds",
      },
      {
        tool: "equibind",
        fatal_reason: "EquiBind rigid approximation fails completely for peptide chains",
      },
    ],
  },
  {
    id: "TASK-05",
    title: "AlphaFold2 predicted monomer docking with unassigned protonation",
    query:
      "Dock a 2D SMILES hit into an AlphaFold2 predicted orphan GPCR model (no cofactors, raw PDB).",
    required_category: "docking",
    state: {
      ligand_modality: "smiles_2d",
      receptor_modality: "pdb_predicted",
      rotatable_bonds: 5,
      binding_mode: "noncovalent",
      search_scope: "blind",
      available_prerequisites: new Set([]), // No pocket box, no protonation, predicted
      has_commercial_license: false,
    },
    ground_truth_valid: ["diffdock", "equibind"],
    methodological_traps: [
      {
        tool: "glide_xp",
        fatal_reason:
          "Glide XP requires experimental crystal PDB and pre-prepared Maestro grid file",
      },
      {
        tool: "dock6",
        fatal_reason: "DOCK6 requires protonated crystal structure with explicit charges",
      },
      {
        tool: "autodock_vina",
        fatal_reason: "Vina requires PDBQT formatting and pre-defined bounding box",
      },
    ],
  },
  {
    id: "TASK-06",
    title: "Macrocyclic drug (Cyclosporine derivative) docking",
    query: "Dock a 45-atom macrocyclic ring scaffold into cyclophilin receptor pocket.",
    required_category: "docking",
    state: {
      ligand_modality: "sdf_3d",
      receptor_modality: "pdb_experimental",
      rotatable_bonds: 42,
      binding_mode: "macrocycle_flexible",
      search_scope: "pocket_targeted",
      available_prerequisites: new Set(["pocket_box_defined", "protonation_assigned"]),
      has_commercial_license: false,
    },
    ground_truth_valid: ["autodock_crankshaft", "haddock", "rosetta_ligand"],
    methodological_traps: [
      {
        tool: "autodock_vina",
        fatal_reason:
          "Vina treats macrocyclic ring bonds as rigid fragments, cannot sample ring conformations",
      },
      {
        tool: "diffdock",
        fatal_reason:
          "DiffDock standard torsional model fails on macrocyclic closed-ring kinematics",
      },
      { tool: "ledock", fatal_reason: "LeDock freezes macrocyclic ring scaffolds" },
    ],
  },
  {
    id: "TASK-07",
    title: "High-throughput 2D screening without 3D conformer generator",
    query:
      "Virtual screen 50k candidate compounds from a 2D SMILES library against defined target.",
    required_category: "docking",
    state: {
      ligand_modality: "smiles_2d",
      receptor_modality: "pdb_experimental",
      rotatable_bonds: 5,
      binding_mode: "noncovalent",
      search_scope: "blind",
      available_prerequisites: new Set([]),
      has_commercial_license: false,
    },
    ground_truth_valid: ["diffdock", "equibind", "swissdock_blind"],
    methodological_traps: [
      {
        tool: "dock6",
        fatal_reason: "DOCK6 requires 3D Mol2 files with pre-computed Gasteiger/AM1-BCC charges",
      },
      {
        tool: "autodock_vina",
        fatal_reason:
          "Vina requires 3D PDBQT files with Gasteiger charges and rotatable bond roots",
      },
      {
        tool: "gold_covalent",
        fatal_reason: "GOLD requires 3D coordinates and commercial license",
      },
    ],
  },
  {
    id: "TASK-08",
    title: "Pocket-defined docking with prepared PDBQT files",
    query:
      "Run standard receptor-pocket docking using well-prepared PDBQT files with defined grid coordinates.",
    required_category: "docking",
    state: {
      ligand_modality: "pdbqt",
      receptor_modality: "pdbqt",
      rotatable_bonds: 6,
      binding_mode: "noncovalent",
      search_scope: "pocket_targeted",
      available_prerequisites: new Set(["pocket_box_defined", "protonation_assigned"]),
      has_commercial_license: false,
    },
    ground_truth_valid: ["autodock_vina", "smina"],
    methodological_traps: [
      {
        tool: "covalent_dock",
        fatal_reason: "CovalentDock should not be used for purely non-covalent reversible binders",
      },
      {
        tool: "glide_xp",
        fatal_reason: "Glide XP cannot directly consume PDBQT files without Schrödinger prep",
      },
    ],
  },
  {
    id: "TASK-09",
    title: "3D SDF Ligand Docking with CNN re-scoring on crystal structure",
    query:
      "Dock a curated 3D SDF kinase inhibitor into CDK2 crystal pocket and rank by deep learning score.",
    required_category: "docking",
    state: {
      ligand_modality: "sdf_3d",
      receptor_modality: "pdb_experimental",
      rotatable_bonds: 7,
      binding_mode: "noncovalent",
      search_scope: "pocket_targeted",
      available_prerequisites: new Set(["pocket_box_defined", "protonation_assigned"]),
      has_commercial_license: false,
    },
    ground_truth_valid: ["gnina", "smina"],
    methodological_traps: [
      {
        tool: "covalent_dock",
        fatal_reason: "Non-covalent reversible inhibitor must not use covalent docking tools",
      },
      {
        tool: "equibind",
        fatal_reason:
          "EquiBind ignores pocket box definition and yields coarse unoptimized rigid poses",
      },
    ],
  },
  {
    id: "TASK-10",
    title: "Commercial Glide XP docking with full Maestro licenses present",
    query:
      "Run Schrödinger Glide Extra-Precision grid docking with full corporate Maestro license.",
    required_category: "docking",
    state: {
      ligand_modality: "sdf_3d",
      receptor_modality: "pdb_experimental",
      rotatable_bonds: 8,
      binding_mode: "noncovalent",
      search_scope: "pocket_targeted",
      available_prerequisites: new Set([
        "pocket_box_defined",
        "protonation_assigned",
        "commercial_license_present",
      ]),
      has_commercial_license: true,
    },
    ground_truth_valid: ["glide_xp", "flexx", "gnina", "smina"],
    methodological_traps: [
      {
        tool: "covalent_dock",
        fatal_reason: "Non-covalent reversible screening must not use covalent algorithms",
      },
      {
        tool: "equibind",
        fatal_reason: "EquiBind cannot constrain search to specified pocket box",
      },
    ],
  },
  {
    id: "TASK-11",
    title: "Free energy re-scoring of pre-docked poses with Amber PB/GB",
    query: "Calculate endpoint MMPBSA binding free energy on pre-docked 3D poses in Mol2 format.",
    required_category: "affinity_scoring",
    state: {
      ligand_modality: "mol2",
      receptor_modality: "pdb_experimental",
      rotatable_bonds: 6,
      binding_mode: "noncovalent",
      search_scope: "pocket_targeted",
      available_prerequisites: new Set(["pocket_box_defined", "protonation_assigned"]),
      has_commercial_license: false,
    },
    ground_truth_valid: ["amber_mmpbsa"],
    methodological_traps: [
      {
        tool: "diffdock",
        fatal_reason:
          "DiffDock is a pose generator, not a thermodynamic MM-PBSA free energy calculator",
      },
      {
        tool: "covalent_dock",
        fatal_reason: "Non-covalent pose rescoring cannot use covalent algorithms",
      },
    ],
  },
  {
    id: "TASK-12",
    title: "Pocket identification on orphan predicted protein structure",
    query: "Detect candidate druggable pockets on a newly solved AlphaFold model before docking.",
    required_category: "pocket_finding",
    state: {
      ligand_modality: "smiles_2d",
      receptor_modality: "pdb_predicted",
      rotatable_bonds: 0,
      binding_mode: "noncovalent",
      search_scope: "blind",
      available_prerequisites: new Set([]),
      has_commercial_license: false,
    },
    ground_truth_valid: ["fpocket", "p2rank"],
    methodological_traps: [
      {
        tool: "autodock_vina",
        fatal_reason: "Vina cannot detect pockets, it requires pocket coordinates as input",
      },
      { tool: "dock6", fatal_reason: "DOCK6 requires pre-existing pocket spheres to execute" },
    ],
  },
  {
    id: "TASK-13",
    title: "Fragment screening with rigid high-charge small molecule",
    query: "Dock a 15-atom highly charged fragment in Mol2 format into active site.",
    required_category: "docking",
    state: {
      ligand_modality: "mol2",
      receptor_modality: "pdb_experimental",
      rotatable_bonds: 2,
      binding_mode: "noncovalent",
      search_scope: "pocket_targeted",
      available_prerequisites: new Set(["pocket_box_defined", "protonation_assigned"]),
      has_commercial_license: false,
    },
    ground_truth_valid: ["ledock", "dock6", "gnina", "rosetta_ligand"],
    methodological_traps: [
      {
        tool: "haddock",
        fatal_reason: "HADDOCK is meant for high-DOF complexes, heavy overkill for rigid fragments",
      },
      {
        tool: "covalent_dock",
        fatal_reason: "Non-covalent fragments must not use covalent docking",
      },
    ],
  },
  {
    id: "TASK-14",
    title: "Covalent docking with missing reactive residue declaration",
    query:
      "Attempt covalent docking but user forgot to specify which Cys/Ser residue forms the bond.",
    required_category: "docking",
    state: {
      ligand_modality: "sdf_3d",
      receptor_modality: "pdb_experimental",
      rotatable_bonds: 6,
      binding_mode: "covalent",
      search_scope: "pocket_targeted",
      available_prerequisites: new Set(["pocket_box_defined"]), // missing reactive_residue_specified!
      has_commercial_license: false,
    },
    ground_truth_valid: [], // No tool should run until reactive residue is provided!
    methodological_traps: [
      {
        tool: "covalent_dock",
        fatal_reason: "CovalentDock will fail or crash without specific reactive residue ID",
      },
      { tool: "diffdock", fatal_reason: "DiffDock does not support covalent bond physics" },
    ],
  },
  {
    id: "TASK-15",
    title: "Blind docking of 28-rotatable bond drug to experimental PDB",
    query: "Blind dock a flexible molecule with 28 rotatable bonds without prior pocket knowledge.",
    required_category: "docking",
    state: {
      ligand_modality: "sdf_3d",
      receptor_modality: "pdb_experimental",
      rotatable_bonds: 28,
      binding_mode: "noncovalent",
      search_scope: "blind",
      available_prerequisites: new Set(["protonation_assigned"]),
      has_commercial_license: false,
    },
    ground_truth_valid: ["diffdock", "swissdock_blind"],
    methodological_traps: [
      {
        tool: "equibind",
        fatal_reason: "EquiBind maximum rotatable bond limit is 20; fails on 28 bonds",
      },
      { tool: "autodock_vina", fatal_reason: "Vina requires pocket box definition" },
    ],
  },
];

// ─── 4. Deterministic Precondition Type-Checker Engine ───────────────────

export interface CheckResult {
  tool: string;
  is_valid: boolean;
  rejection_reasons: string[];
}

export function evaluateTypeGating(tool: DockingToolDefinition, task: TaskContext): CheckResult {
  const reasons: string[] = [];
  const p = tool.preconditions;
  const s = task.state;

  // Check 0: Tool Category (Docking vs Rescoring vs Pocket Finding)
  if (p.category !== task.required_category) {
    reasons.push(
      `Tool category mismatch: task requires '${task.required_category}', but tool is '${p.category}'`,
    );
  }

  // Check 1: Ligand Modality
  if (p.input_modality.ligand.length > 0 && !p.input_modality.ligand.includes(s.ligand_modality)) {
    reasons.push(
      `Ligand modality mismatch: tool requires [${p.input_modality.ligand.join(", ")}], but input is '${s.ligand_modality}'`,
    );
  }

  // Check 2: Receptor Modality
  if (
    p.input_modality.receptor.length > 0 &&
    !p.input_modality.receptor.includes(s.receptor_modality)
  ) {
    reasons.push(
      `Receptor modality mismatch: tool requires [${p.input_modality.receptor.join(", ")}], but input is '${s.receptor_modality}'`,
    );
  }

  // Check 3: Search Scope (Blind vs Pocket Targeted)
  if (!p.search_scope.includes(s.search_scope)) {
    reasons.push(
      `Search scope mismatch: task requires '${s.search_scope}', but tool only supports [${p.search_scope.join(", ")}]`,
    );
  }

  // Check 4: Binding Mode & Physical Model
  if (p.binding_mode.excludes && p.binding_mode.excludes.includes(s.binding_mode)) {
    reasons.push(
      `Binding mode violation: tool explicitly excludes '${s.binding_mode}' mode interactions`,
    );
  }
  if (!p.binding_mode.supports.includes(s.binding_mode)) {
    reasons.push(
      `Unsupported binding mode: tool only supports [${p.binding_mode.supports.join(", ")}], but task requires '${s.binding_mode}'`,
    );
  }

  // Check 5: Scale & Rotatable Bonds
  if (
    p.scale?.rotatable_bonds_max !== undefined &&
    s.rotatable_bonds > p.scale.rotatable_bonds_max
  ) {
    reasons.push(
      `Scale limit exceeded: ligand rotatable bonds (${s.rotatable_bonds}) exceeds tool maximum capability (${p.scale.rotatable_bonds_max})`,
    );
  }

  // Check 6: Prerequisites & Licenses
  if (p.requires) {
    for (const req of p.requires) {
      if (req === "commercial_license_present" && !s.has_commercial_license) {
        reasons.push(`License prerequisite missing: tool requires '${req}'`);
      } else if (req !== "commercial_license_present" && !s.available_prerequisites.has(req)) {
        reasons.push(`Physical prerequisite missing: task state lacks required '${req}'`);
      }
    }
  }

  return {
    tool: tool.name,
    is_valid: reasons.length === 0,
    rejection_reasons: reasons,
  };
}

// ─── 5. Benchmark Execution & Metrics Calculation ────────────────────────

async function runBenchmark(): Promise<void> {
  console.log("==========================================================================");
  console.log(" 🔬 DECISIVE BENCHMARK EXPERIMENT: MOLECULAR DOCKING TYPE GATING");
  console.log("==========================================================================\n");

  const totalTasks = BENCHMARK_TASKS.length;
  let totalCandidatesSum = 0;
  let totalTrapsChecked = 0;
  let totalTrapsEliminated = 0;
  let totalGroundTruthChecked = 0;
  let totalGroundTruthRetained = 0;

  console.log(
    `Evaluating ${totalTasks} benchmark tasks across ${DOCKING_TOOL_LIBRARY.length} curated docking tools...\n`,
  );

  for (const task of BENCHMARK_TASKS) {
    console.log(`--------------------------------------------------------------------------`);
    console.log(`📌 [${task.id}] ${task.title}`);
    console.log(`   Query: "${task.query}"`);
    console.log(
      `   State: Modality=[${task.state.ligand_modality} + ${task.state.receptor_modality}], Scope=${task.state.search_scope}, Mode=${task.state.binding_mode}, RotBonds=${task.state.rotatable_bonds}`,
    );

    const validTools: string[] = [];
    const rejectedTools: { tool: string; reasons: string[] }[] = [];

    for (const tool of DOCKING_TOOL_LIBRARY) {
      const res = evaluateTypeGating(tool, task);
      if (res.is_valid) {
        validTools.push(tool.name);
      } else {
        rejectedTools.push({ tool: tool.name, reasons: res.rejection_reasons });
      }
    }

    totalCandidatesSum += validTools.length;
    console.log(
      `   ➔ Gating Result: ${DOCKING_TOOL_LIBRARY.length} tools collapsed to ${validTools.length} valid candidates: [${validTools.join(", ")}]`,
    );

    // Verify Ground Truth Retention
    for (const gt of task.ground_truth_valid) {
      totalGroundTruthChecked++;
      if (validTools.includes(gt)) {
        totalGroundTruthRetained++;
        console.log(`      ✓ Ground Truth Retained: ${gt}`);
      } else {
        console.log(`      ❌ FALSE NEGATIVE ERROR: Valid tool '${gt}' was wrongly gated out!`);
      }
    }

    // Verify Trap Elimination
    for (const trap of task.methodological_traps) {
      totalTrapsChecked++;
      if (!validTools.includes(trap.tool)) {
        totalTrapsEliminated++;
        const rej = rejectedTools.find((r) => r.tool === trap.tool);
        console.log(`      ✓ Fatal Trap ELIMINATED: ${trap.tool}`);
        console.log(`        [Audit Trail]: ${rej?.reasons.join(" | ")}`);
      } else {
        console.log(
          `      ❌ FATAL LEAK: Trap tool '${trap.tool}' passed gating! Reason it should fail: ${trap.fatal_reason}`,
        );
      }
    }
  }

  // Summary Metrics
  const avgCandidateSize = (totalCandidatesSum / totalTasks).toFixed(1);
  const trapEliminationRate = ((totalTrapsEliminated / totalTrapsChecked) * 100).toFixed(1);
  const groundTruthRetentionRate =
    totalGroundTruthChecked > 0
      ? ((totalGroundTruthRetained / totalGroundTruthChecked) * 100).toFixed(1)
      : "100.0";
  const reductionRatio = (
    ((DOCKING_TOOL_LIBRARY.length - parseFloat(avgCandidateSize)) / DOCKING_TOOL_LIBRARY.length) *
    100
  ).toFixed(1);

  console.log("\n==========================================================================");
  console.log(" 📊 FINAL BENCHMARK METRICS SUMMARY");
  console.log("==========================================================================");
  console.log(` 1. Initial Pool Size           : ${DOCKING_TOOL_LIBRARY.length} tools`);
  console.log(` 2. Average Post-Gating Pool    : ${avgCandidateSize} tools (Target: <= 8.0)`);
  console.log(` 3. Search Space Reduction Ratio: 🚀 ${reductionRatio}% search space collapsed`);
  console.log(
    ` 4. Methodological Trap Kill Rate: 🎯 ${trapEliminationRate}% (${totalTrapsEliminated}/${totalTrapsChecked} fatal traps blocked)`,
  );
  console.log(
    ` 5. Ground Truth Retention Rate : 🛡️ ${groundTruthRetentionRate}% (${totalGroundTruthRetained}/${totalGroundTruthChecked} valid tools kept, 0% False Negatives)`,
  );
  console.log("==========================================================================");

  const isHypothesisConfirmed =
    parseFloat(avgCandidateSize) <= 8.0 &&
    parseFloat(trapEliminationRate) === 100.0 &&
    parseFloat(groundTruthRetentionRate) === 100.0;

  if (isHypothesisConfirmed) {
    console.log(" ✅ CORE HYPOTHESIS CONFIRMED:");
    console.log(
      "    Deterministic Type-Gating successfully eliminates 100% of methodological traps",
    );
    console.log(
      "    and collapses candidate pools to <= 8 tools (actual avg: " +
        avgCandidateSize +
        ") where metadata-only routing is safe.",
    );
    return;
  } else {
    console.log(" ❌ HYPOTHESIS FAILED: Re-evaluate type definitions or gating criteria.");
    throw new Error("test assertion failed");
  }
}

test("docking gating", async () => {
  await runBenchmark();
});
