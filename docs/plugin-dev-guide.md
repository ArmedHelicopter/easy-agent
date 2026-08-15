# Plugin Developer Guide: Scientific Domain Plugins (AI4S)

This guide walks through creating, packaging, testing, and distributing scientific domain plugins for Easy Agent with deterministic precondition type-gating.

---

## 1. Plugin Directory Structure

A scientific domain plugin is a self-contained directory with `.easy-agent-plugin/plugin.json`, domain skills, expert agent definitions, and physical test fixtures:

```text
my-scientific-plugin/
├── .easy-agent-plugin/
│   └── plugin.json                   # Manifest with scientificPreconditions metadata
├── skills/
│   ├── reaction-prediction/
│   │   └── SKILL.md                  # Skill instructions with 5-predicate frontmatter
│   └── retrosynthesis-planner/
│       └── SKILL.md
├── agents/
│   └── synthesis-expert.md           # Scoped expert agent definition
├── tests/
│   └── fixtures/                     # Test molecules / PDBs / SDFs
└── README.md
```

---

## 2. Step-by-Step Tutorial: Building a Chemical Reaction Prediction Plugin

### Step 2.1: Author the Manifest (`.easy-agent-plugin/plugin.json`)

Declare the plugin's metadata, exported expert groups, and scientific capabilities:

```json
{
  "name": "reaction-predictor",
  "version": "1.0.0",
  "description": "Chemical reaction outcome and yield prediction with SMILES/RDKit precondition validation",
  "author": "Cheminformatics Lab",
  "license": "MIT",
  "skills": ["./skills"],
  "agents": ["./agents"],
  "scientificPreconditions": {
    "vocabulary": "./scientific-types.yaml",
    "domainCategory": "chemical_synthesis",
    "expertGroups": ["synthesis", "cheminformatics"],
    "predicateTypes": ["accepts", "scale", "requires_state"],
    "defaultStatus": "verified",
    "auditChannelEnabled": true
  }
}
```

### Step 2.2: Author Skills with 5-Predicate Frontmatter (`skills/reaction-prediction/SKILL.md`)

```yaml
---
name: reaction-prediction
description: Predicts major organic reaction products from reactant SMILES.
group: synthesis
groups:
  - synthesis
  - cheminformatics
preconditions:
  contract_version: "1.0"
  category: reaction_outcome
  accepts:
    reactants:
      - smiles_2d
      - rxn_smiles
  scale:
    heavy_atoms:
      min: 2
      max: 120
      soft_max: 180
      unit: count
  requires_state:
    - atom_mapping_validated
allowed-tools:
  - Read
  - Write
  - Bash
---
# Chemical Reaction Prediction Skill

## Overview
Predicts reaction mechanisms and major organic transformation products using local RDKit and Transformer models.
```

### Step 2.3: Author an Expert Sub-Agent (`agents/synthesis-expert.md`)

```markdown
---
name: synthesis-expert
description: Autonomous chemical synthesis planning and reaction outcome specialist.
skillGroups:
  - synthesis
  - cheminformatics
tools:
  - Skill
  - SkillSearch
  - FileRead
  - FileWrite
  - Bash
---
You are Synthesis Expert, a specialized chemical synthesis AI sub-agent.
You inspect reaction SMILES, verify atom mapping prerequisites, and compute forward reaction products.
```

---

## 3. Testing & Validating Your Plugin

### 3.1 Local Development Load Test
In your local Easy Agent session or test script:

```typescript
import { loadPlugin } from "easy-agent/plugins/loader.js";

const loaded = await loadPlugin({
  root: "./my-scientific-plugin",
  pluginId: "reaction-predictor@local",
  strict: true,
});

console.log(`Loaded ${loaded.skills.length} skills and ${loaded.agents.length} agents`);
```

### 3.2 Precondition Gating Validation
Ensure skills properly gate invalid inputs and register with `auditChannel`:

```typescript
import { getGatedSkills } from "easy-agent/services/skills/registry.js";

const state = {
  activeLigand: { format: "pdbqt" }, // Incompatible with reaction-prediction (expects smiles_2d)
  pipelineStates: new Set(),
};

const gated = getGatedSkills(["synthesis"], state);
// Reaction prediction is safely blocked; rejection reason logged to auditChannel
```

---

## 4. Best Practices for Scientific Plugin Authors

1. **Explicit Units**: Always declare physical units in `scale` predicates (`unit: "angstrom"`, `unit: "count"`, `unit: "kcal_per_mol"`).
2. **Soft vs. Hard Boundaries**: Use `soft_max` for performance degradation boundaries (warns model) and `max` for absolute computational failure.
3. **No Heavy Binaries in Git**: Distribute scripts and recipes; use environment pre-checks (`/plugin check-env`) to verify local user installations of Python, PyTorch, RDKit, or OpenMM.
