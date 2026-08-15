---
name: fpocket
description: Geometry-based binding pocket detection using Voronoi tessellation and alpha spheres. Calculates grid box centers for targeted docking.
group: docking
groups:
  - docking
  - scientific
preconditions:
  contract_version: "1.0"
  category: pocket_finding
  search_scope:
    - blind
  accepts:
    receptor:
      - pdb_experimental
      - pdb_predicted
allowed-tools:
  - Read
  - Write
  - Bash
---
# Fpocket Binding Pocket Detection
Detects druggable cavities on protein targets.
