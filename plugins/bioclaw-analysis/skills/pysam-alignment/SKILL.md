---
name: pysam-alignment
description: High-throughput BAM/SAM alignment reading, depth calculation, and flag inspection.
group: genomics
groups:
  - genomics
  - alignment
preconditions:
  contract_version: "1.0"
  category: alignment_analysis
  accepts:
    alignment:
      - bam
      - sam
  requires_state:
    - bam_indexed
allowed-tools:
  - Read
  - Write
  - Bash
---
# PySAM Alignment Processing
Processes BAM records, extracts CIGAR strings, and computes site-specific read depths.
