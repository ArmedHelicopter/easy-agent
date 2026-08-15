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
