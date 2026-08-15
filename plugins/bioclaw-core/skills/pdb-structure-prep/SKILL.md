---
name: pdb-structure-prep
description: "Protein structure preparation: strips non-essential water/crystallization agents, completes missing sidechains, and adds polar hydrogens."
group: docking
groups:
  - docking
  - scientific
preconditions:
  contract_version: "1.0"
  category: structure_preparation
  accepts:
    receptor:
      - pdb_experimental
      - pdb_predicted
  scale:
    resolution:
      min: 0.5
      max: 3.5
      soft_max: 4.0
      unit: angstrom
allowed-tools:
  - Read
  - Write
  - Bash
---
# PDB Structure Preparation
Prepares protein crystal coordinates for molecular docking.
