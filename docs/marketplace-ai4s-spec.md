# Easy Agent AI4S Plugin Marketplace Specification

**Marketplace Identifier**: `ai4s`  
**Catalog Path**: `marketplaces/ai4s/.easy-agent-plugin/marketplace.json`  
**Target Release**: Stage 36 — Packaging, Distribution & Documentation  
**Repository**: [https://github.com/ConardLi/easy-agent](https://github.com/ConardLi/easy-agent)

---

## 1. Marketplace Overview

The **AI for Science (AI4S) Marketplace** provides a modular, version-controlled distribution registry for 1,800+ biological, chemical, genomic, and data science skills.

Instead of monolithic skill directories, researchers install domain-specific plugins on demand with verified 5-predicate physical contracts and scoped expert sub-agents.

```text
marketplaces/ai4s/
├── .easy-agent-plugin/
│   └── marketplace.json               # Catalog index of all @ai4s/* plugins
└── plugins/
    ├── bioclaw-docking/               # Molecular docking suite
    ├── bioclaw-cheminformatics/       # RDKit, fingerprints, MedChem filters
    ├── bioclaw-genomics/              # Variant calling, PySAM, alignment
    ├── bioclaw-single-cell/           # Scanpy, AnnData, Single-cell Atlas
    ├── bioclaw-structural-biology/    # PDB, AlphaFold, Cryo-EM
    ├── bioclaw-neuroscience/          # Electrophysiology, spike sorting
    ├── bioclaw-academic-research/     # Citation index, paper drafting
    ├── bioclaw-lab-automation/        # Opentrons protocols, liquid handling
    └── bioclaw-data-science/          # Statistical modeling, ML regression
```

---

## 2. Marketplace Manifest Specification (`marketplace.json`)

The catalog follows Easy Agent Stage 35/36 Marketplace Schema:

```json
{
  "name": "ai4s",
  "version": "1.0.0",
  "description": "Official Easy Agent AI for Science Plugin Marketplace",
  "author": "Easy Agent Core & AI4S Working Group",
  "license": "MIT",
  "homepage": "https://github.com/ConardLi/easy-agent",
  "plugins": [
    {
      "name": "bioclaw-docking",
      "version": "1.0.0",
      "description": "Structure-based drug design and molecular docking suite with deterministic type-gating",
      "source": "./plugins/bioclaw-docking",
      "category": "molecular_docking",
      "expertGroups": ["docking", "structure_prep", "pocket_finding"],
      "skillCount": 10
    },
    {
      "name": "bioclaw-cheminformatics",
      "version": "1.0.0",
      "description": "Cheminformatics toolkit: RDKit conformer generation, Morgan fingerprints, and MedChem filters",
      "source": "./plugins/bioclaw-cheminformatics",
      "category": "cheminformatics",
      "expertGroups": ["drugclaw", "medgeclaw", "cheminformatics"],
      "skillCount": 11
    },
    {
      "name": "bioclaw-genomics",
      "version": "1.0.0",
      "description": "Genomic sequence alignment, variant calling, and comparative genomics suite",
      "source": "./plugins/bioclaw-genomics",
      "category": "genomics",
      "expertGroups": ["omics", "omicsclaw", "evoskills", "genomics"],
      "skillCount": 53
    },
    {
      "name": "bioclaw-single-cell",
      "version": "1.0.0",
      "description": "Single-cell RNA-seq and spatial transcriptomics analysis toolkit (Scanpy, AnnData, scVI)",
      "source": "./plugins/bioclaw-single-cell",
      "category": "single_cell_transcriptomics",
      "expertGroups": ["single_cell", "spatial_transcriptomics"],
      "skillCount": 81
    },
    {
      "name": "bioclaw-structural-biology",
      "version": "1.0.0",
      "description": "Macromolecular structural biology, AlphaFold models, PDB processing, and Cryo-EM analysis",
      "source": "./plugins/bioclaw-structural-biology",
      "category": "structural_biology",
      "expertGroups": ["bioskills", "openclaw", "clawbio", "bioclaw", "adaptyv", "structural_biology"],
      "skillCount": 68
    },
    {
      "name": "bioclaw-neuroscience",
      "version": "1.0.0",
      "description": "Neuroscience, electrophysiology, neural spike sorting, and brain imaging toolkit",
      "source": "./plugins/bioclaw-neuroscience",
      "category": "neuroscience",
      "expertGroups": ["neuroclaw", "neuroscience"],
      "skillCount": 13
    },
    {
      "name": "bioclaw-academic-research",
      "version": "1.0.0",
      "description": "Academic literature search, hypothesis synthesis, and scientific paper drafting suite",
      "source": "./plugins/bioclaw-academic-research",
      "category": "academic_research",
      "expertGroups": ["scientific", "sciagent", "kdense", "sragent", "pantheon", "nobel"],
      "skillCount": 44
    },
    {
      "name": "bioclaw-lab-automation",
      "version": "1.0.0",
      "description": "Wet-lab automation, Opentrons liquid handling protocols, and CAD hardware drivers",
      "source": "./plugins/bioclaw-lab-automation",
      "category": "lab_automation",
      "expertGroups": ["labclaw", "automation"],
      "skillCount": 20
    },
    {
      "name": "bioclaw-data-science",
      "version": "1.0.0",
      "description": "Scientific data analysis, statistical modeling, machine learning, and visualization toolkit",
      "source": "./plugins/bioclaw-data-science",
      "category": "data_science",
      "expertGroups": ["data_science", "statistics", "machine_learning"],
      "skillCount": 1595
    }
  ]
}
```

---

## 3. Installation & Usage Commands

### 3.1 Adding the AI4S Marketplace

```bash
# Add local AI4S marketplace catalog
agent /plugin marketplace add ai4s ./marketplaces/ai4s

# Add remote Git marketplace (when published)
agent /plugin marketplace add ai4s https://github.com/ConardLi/easy-agent-plugins.git#main
```

### 3.2 Installing Domain Plugins

```bash
# Install structure-based drug discovery tools
agent /plugin install bioclaw-docking@ai4s

# Install single-cell transcriptomics tools
agent /plugin install bioclaw-single-cell@ai4s

# Install cheminformatics & RDKit tools
agent /plugin install bioclaw-cheminformatics@ai4s
```

### 3.3 Inspecting Installed Plugins & Expert Agents

```bash
# List all active plugins
agent /plugin list

# Search for skills with physical contract details
agent /skill-search --query "docking" --show-gated

# View audit channel diagnostics for gated tools
agent /plugin audit
```
