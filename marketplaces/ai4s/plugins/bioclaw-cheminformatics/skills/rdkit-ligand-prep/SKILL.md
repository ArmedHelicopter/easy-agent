---
name: rdkit-ligand-prep
description: Cheminformatics 2D-to-3D conformer generation, protonation at pH 7.4, and MMFF94 force-field energy minimization.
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
  - Edit
  - Bash
---
# RDKit Ligand Preparation Skill

## Overview
Prepares small molecule ligands from 1D/2D representation into high-quality 3D conformations with assigned protonation states and optimized MMFF94/UFF geometries.

## Python Script Template
```python
from rdkit import Chem
from rdkit.Chem import AllChem

def prepare_ligand(smiles: str, output_path: str):
    mol = Chem.MolFromSmiles(smiles)
    mol = Chem.AddHs(mol)
    AllChem.EmbedMolecule(mol, AllChem.ETKDGv3())
    AllChem.MMFFOptimizeMolecule(mol)
    writer = Chem.SDWriter(output_path)
    writer.write(mol)
    writer.close()
```
