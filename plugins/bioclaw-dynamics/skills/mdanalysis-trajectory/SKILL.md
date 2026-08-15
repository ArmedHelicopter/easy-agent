---
name: mdanalysis-trajectory
description: Trajectory processing, RMSD/RMSF calculation, radius of gyration, and hydrogen bond occupancy analysis.
group: dynamics
groups:
  - dynamics
  - trajectory
preconditions:
  contract_version: "1.0"
  category: trajectory_analysis
  accepts:
    receptor:
      - pdb_experimental
      - pdb_predicted
  requires_state:
    - trajectory_periodic_fixed
allowed-tools:
  - Read
  - Write
  - Bash
---
# MDAnalysis Trajectory Processing
Extracts conformational transitions and RMSD time series from DCD/XTC trajectories.
