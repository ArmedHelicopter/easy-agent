---
name: rdkit-ligand-prep
description: Generate a 3D conformer and assign Gasteiger charges, writing SDF or PDBQT.
group: docking
produces_state:
  - charges_assigned
---

# RDKit ligand prep

Turns SMILES/2D SDF into sdf_3d or pdbqt and should produce `charges_assigned`.
