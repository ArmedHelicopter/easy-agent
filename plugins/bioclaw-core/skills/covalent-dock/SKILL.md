---
name: covalent-dock
description: Covalent docking protocol to simulate irreversible chemical bond formation between ligand warhead and nucleophilic protein residues (Cys, Ser, Lys).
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
      - sdf_3d
      - pdbqt
    receptor:
      - pdb_experimental
  requires_state:
    - pocket_defined
    - reactive_residue_specified
  excludes:
    binding_mode:
      - noncovalent
allowed-tools:
  - Read
  - Write
  - Bash
---
# Covalent Docking
Models covalent adduct formation.
