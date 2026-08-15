---
name: diffdock
description: DiffDock molecular docking for blind and targeted pose prediction from PDB structure plus SMILES/SDF.
group: docking
groups:
  - docking
  - scientific
preconditions:
  contract_version: "1.0"
  category: docking
  search_scope:
    - blind
    - pocket_targeted
  accepts:
    ligand:
      - smiles_2d
      - sdf_3d
      - mol2
    receptor:
      - pdb_experimental
      - pdb_predicted
  scale:
    rotatable_bonds:
      min: 0
      max: 20
      soft_max: 30
      unit: count
  excludes:
    binding_mode:
      - covalent
allowed-tools:
  - Read
  - Write
  - Bash
---
# DiffDock Skill
Diffusion-based molecular docking tool.
