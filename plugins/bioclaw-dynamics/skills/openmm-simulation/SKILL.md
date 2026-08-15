---
name: openmm-simulation
description: GPU-accelerated molecular dynamics simulation with AMBER and CHARMM force fields.
group: dynamics
groups:
  - dynamics
  - simulation
preconditions:
  contract_version: "1.0"
  category: molecular_dynamics
  accepts:
    receptor:
      - pdb_experimental
  requires_state:
    - protonation_assigned
    - system_solvated
    - ions_neutralized
allowed-tools:
  - Read
  - Write
  - Bash
---
# OpenMM Molecular Dynamics Simulation
Runs GPU-accelerated implicit and explicit solvent MD simulations.
