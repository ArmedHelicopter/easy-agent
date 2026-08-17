---
name: autodock-vina
description: Alternate Vina wrapper that shells out to a conda vina binary with a different exhaustiveness default.
group: docking
---

# AutoDock Vina (conda wrapper)

This body is intentionally different from the docking/autodock-vina skill so the loader must keep both as variants instead of silently overwriting.
Uses conda-installed vina. Exhaustiveness 32. Still PDBQT + pocket only.
