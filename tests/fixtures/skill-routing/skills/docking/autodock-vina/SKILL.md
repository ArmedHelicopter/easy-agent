---
name: autodock-vina
description: Empirical scoring molecular docking for a known binding site. Requires PDBQT receptor and ligand plus a grid box.
group: docking
when_to_use: Use when the pocket box is defined and both molecules are PDBQT.
---

# AutoDock Vina

Grid-based docking with BFGS local search. Do not use for blind docking or covalent warheads.

Requires `pocket_defined` and `charges_assigned`. PDBQT only. Rotatable bonds preferably ≤ 12.
