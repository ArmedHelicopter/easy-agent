---
name: biopython-seq
description: Sequence manipulation, codon translation, reverse complement, and FASTA/GenBank parsing.
group: sequence
groups:
  - sequence
  - genomics
preconditions:
  contract_version: "1.0"
  category: sequence_analysis
  accepts:
    sequence:
      - fasta
      - genbank
allowed-tools:
  - Read
  - Write
  - Bash
---
# BioPython Sequence Analysis
Parses nucleotide/amino acid FASTA sequences and performs translation and ORF discovery.
