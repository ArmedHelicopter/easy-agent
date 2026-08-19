---
name: autodock-vina
description: Empirical scoring molecular docking tool for known binding sites. Requires PDBQT formatted receptor and ligand, along with grid box dimensions.
group: docking
groups:
  - docking
  - scientific
preconditions:
  contract_version: "1.0"
  category: docking
  search_scope:
    - pocket_targeted
  accepts:
    ligand:
      - pdbqt
    receptor:
      - pdbqt
      - pdb_experimental
  requires_state:
    - pocket_defined
    - charges_assigned
  scale:
    rotatable_bonds:
      min: 0
      max: 12
      soft_max: 16
      unit: count
  excludes:
    binding_mode:
      - covalent
allowed-tools:
  - Read
  - Write
  - Edit
  - Bash
---
# AutoDock Vina Docking Skill

## Overview
AutoDock Vina performs fast, grid-based molecular docking into a user-defined binding pocket using an empirical scoring function with iterated local search (BFGS).

## Execution Procedure
1. Verify receptor PDBQT: ensure polar hydrogens are added and Gasteiger charges assigned.
2. Verify ligand PDBQT: ensure aromatic carbons and rotatable bonds are parameterized.
3. Compute grid bounding box center (center_x, center_y, center_z) and box size (size_x, size_y, size_z).
4. In this repository, run docking through the deterministic runner (not a hand-built vina.exe line):
```bash
npx tsx src/services/scientific/runVinaCli.ts \
  --receptor receptor.pdbqt --ligand ligand.pdbqt \
  --out docked_poses.pdbqt
```
5. Read `docked_poses.pdbqt` and confirm ATOM records exist. Extract the top score from the runner/Vina stdout. Do not report success if the file is missing.
