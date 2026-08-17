---
name: fpocket
description: Detect ligand-binding pockets on a protein structure and emit a grid box.
group: pocket_finding
produces_state:
  - pocket_defined
---

# Fpocket

Computes pocket centers from a PDB. After success the session should gain `pocket_defined`.
