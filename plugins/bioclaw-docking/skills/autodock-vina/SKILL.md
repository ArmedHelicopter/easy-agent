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
4. Run docking:
```bash
vina --receptor receptor.pdbqt --ligand ligand.pdbqt \
     --center_x $CENTER_X --center_y $CENTER_Y --center_z $CENTER_Z \
     --size_x $SIZE_X --size_y $SIZE_Y --size_z $SIZE_Z \
     --out docked_poses.pdbqt --exhaustiveness 8
```
5. Extract top binding energy pose (kcal/mol) and root-mean-square deviation (RMSD).
