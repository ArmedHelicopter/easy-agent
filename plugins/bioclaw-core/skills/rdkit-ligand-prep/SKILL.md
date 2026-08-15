---
name: rdkit-ligand-prep
description: "Cheminformatics 2D-to-3D conformer generation, protonation at pH 7.4, and MMFF94 force-field energy minimization."
group: docking
groups:
  - docking
  - scientific
preconditions:
  contract_version: "1.0"
  category: ligand_preparation
  search_scope:
    - blind
    - pocket_targeted
  accepts:
    ligand:
      - smiles_2d
      - sdf_2d
      - mol2
  scale:
    heavy_atoms:
      min: 2
      max: 100
      unit: count
allowed-tools:
  - Read
  - Write
  - Bash
---
# RDKit Ligand Preparation
Converts 1D/2D chemical structures to energy-minimized 3D conformers.
