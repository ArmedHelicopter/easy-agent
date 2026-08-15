---
name: mm-gbsa-rescore
description: Endpoint Molecular Mechanics Generalized Born Surface Area (MM-GBSA) binding free energy calculation on docked complexes.
group: docking
groups:
  - docking
  - scientific
preconditions:
  contract_version: "1.0"
  category: affinity_scoring
  accepts:
    ligand:
      - sdf_3d
      - mol2
    receptor:
      - pdb_experimental
  requires_state:
    - pocket_defined
    - charges_assigned
  excludes:
    binding_mode:
      - covalent
allowed-tools:
  - Read
  - Write
  - Bash
---
# MM-GBSA Free Energy Rescoring Skill

## Overview
Computes endpoint binding free energies ($\Delta G_{\text{bind}} = \Delta E_{\text{MM}} + \Delta G_{\text{solv}} - T\Delta S$) for docked receptor-ligand complexes using implicit continuum solvent models.
