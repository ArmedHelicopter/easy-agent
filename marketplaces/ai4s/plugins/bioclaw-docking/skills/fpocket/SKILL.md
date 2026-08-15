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

## Overview
Fpocket rapidly detects cavities and potential ligand binding sites on protein structures using alpha spheres and Voronoi tessellation.

## Output
Returns ranked druggable cavities with calculated center coordinates (x, y, z) and bounding dimensions (dx, dy, dz) to directly parameterize grid-based docking engines.
