# RFC: Integrating Scientific Precondition Gating with the Plugin System (Stage 35)

- **RFC Number**: 0035-SCIENTIFIC-PLUGIN-INTEGRATION
- **Authors**: Easy Agent Core Team
- **Status**: Proposed / Under Review
- **Target Release**: Stage 35.x ~ Stage 36
- **Depends On**: Stage 17 (Skills Subsystem), Stage 19 (Agent Teams & Scoping), Stage 35 (Plugin Architecture)

---

## 1. Executive Summary

Easy Agent has developed two high-impact capabilities:
1. **Track A (Plugin System / Stage 35)**: Marketplace, dynamic installation (`/plugin install`), lifecycle management, isolation sandbox, and permission rules.
2. **Track B (Scientific Type-Gating & Expert Groups)**: A 5-predicate deterministic type-checker (`accepts`, `scale`, `requires_tag`, `requires_state`, `excludes`), an active audit channel, physical file inspection (`.pdb`, `.sdf`, `.pdbqt`, `.smi`), and lazy-loaded expert agent scoping for 1,600+ AI4S skills.

This RFC establishes a **unified integration specification** uniting both tracks. It positions scientific toolkits (e.g., `bioclaw-docking`, `bioclaw-cheminformatics`) as the **first flagship reference plugins** for Easy Agent's plugin marketplace, enabling modular packaging, on-demand distribution, and automated physical contract verification.

---

## 2. Motivation & Key Problems Solved

| Problem in Unintegrated Model | Integrated Plugin Model Solution |
| :--- | :--- |
| **Monolithic Footprint**: All 1,600+ skills live directly in `.easy-agent/skills/`, bloating repo size and startup scanning time. | **Modular Packaging**: Users install domain packages on demand (e.g., `/plugin install @ai4s/bioclaw-docking`). |
| **Contract Inconsistency**: Scientific preconditions exist only in SKILL.md frontmatter, inaccessible to plugin manager discovery. | **Manifest Schema Extensions**: Manifest (`plugin.json`) declares vocabulary dependencies, expert group capabilities, and precondition levels. |
| **Auditing Siloed from CLI/UI**: Gating audit records are only visible via `SkillSearch --show-gated`. | **Unified Plugin & Gating Audit**: Plugin status, loaded skills, and gated-out physical mismatches surface directly in CLI diagnostics. |

---

## 3. Architecture & Schema Design

### 3.1 Plugin Manifest Extension (`plugin.json`)

We extend `PluginManifest` in `src/plugins/types.ts` with an optional `scientific` namespace:

```typescript
export interface ScientificPluginExtension {
  /** Canonical vocabulary reference file (e.g. "./vocab/scientific-types.yaml") */
  vocabularyPath?: string;
  
  /** Expert groups exported by this plugin */
  expertGroups: string[];
  
  /** Declared domain category (docking, dynamics, omics, quantum, cheminformatics) */
  domainCategory: string;
  
  /** Default precondition verification tier for skills inside this plugin */
  preconditionDefaultStatus: "verified" | "unverified" | "none";
  
  /** Physical environment dependencies (e.g. local Python binaries, conda envs) */
  physicalRuntimeRequirements?: {
    pythonVersion?: string;
    suggestedPackages?: string[];
    nativeBinaries?: string[];
  };
}

export interface ExtendedPluginManifest extends PluginManifest {
  scientific?: ScientificPluginExtension;
}
```

### 3.2 Manifest Example: `@ai4s/bioclaw-docking`

```json
{
  "name": "@ai4s/bioclaw-docking",
  "version": "1.0.0",
  "description": "Structure-based drug design and molecular docking suite with deterministic type-gating",
  "author": "BioTender / Easy Agent Community",
  "license": "MIT",
  "skillsDir": "./skills",
  "agentsDir": "./agents",
  "scientific": {
    "vocabularyPath": "./scientific-types.yaml",
    "domainCategory": "molecular_docking",
    "expertGroups": ["docking", "structure_prep", "pocket_finding"],
    "preconditionDefaultStatus": "verified",
    "physicalRuntimeRequirements": {
      "pythonVersion": ">=3.10",
      "suggestedPackages": ["rdkit", "meeko", "scipy"],
      "nativeBinaries": ["vina", "fpocket"]
    }
  }
}
```

---

## 4. Namespace & Expert Group Mapping

When a plugin `@ai4s/bioclaw-docking` is loaded:
1. **Skill Namespacing**:
   - Internal names: `autodock-vina`, `diffdock`, `fpocket`.
   - Global plugin namespace: `plugin:@ai4s/bioclaw-docking:autodock-vina`.
   - Local expert shortcut: When an expert agent declares `skillGroups: ["docking"]`, it can call `Skill({ skill: "autodock-vina" })` or `Skill({ skill: "@ai4s/bioclaw-docking:autodock-vina" })`.
2. **Registry Injection**:
   - The plugin loader registers skills into `src/services/skills/registry.ts` with their declared `groups` and `preconditions`.
   - Uninstallation (`/plugin uninstall @ai4s/bioclaw-docking`) automatically drains both skills and expert agents from the registry without server restart.

---

## 5. Domain Plugin Breakdown Strategy

Rather than bundling 1,600+ skills into a single massive plugin, the library is segmented into modular packages:

```text
easy-agent-plugin-ecosystem/
├── @ai4s/docking-core         (25 tools: Vina, DiffDock, GNINA, Smina, Fpocket, Covalent)
├── @ai4s/cheminformatics      (40 tools: RDKit conformers, descriptors, Morgan fingerprints, MedChem filters)
├── @ai4s/molecular-dynamics   (30 tools: GROMACS, AmberTools, MDAnalysis, OpenMM prep)
├── @ai4s/genomics-seq         (85 tools: PySAM, BWA, GATK, bcftools, DeepVariant)
└── @ai4s/single-cell-omics    (60 tools: Scanpy, AnnData, Seurat bridge, scVI, DoubletDetection)
```

---

## 6. Audit & Transparency Integration

When running with scientific plugins active:
1. `auditChannel` collects type-checking rejections across all active plugins.
2. `SkillSearch` displays origin plugin tags alongside validity contracts:
   ```text
   Found 2 matching skills:
   - autodock-vina [@ai4s/docking-core v1.0.0]: Empirical grid docking
     [Contract: ligand: [pdbqt] | receptor: [pdbqt, pdb_experimental]]
   - diffdock [@ai4s/docking-core v1.0.0]: Diffusion blind pose prediction
     [Contract: ligand: [smiles_2d, sdf_3d] | receptor: [pdb_experimental, pdb_predicted]]

   Audit Channel (1 tool gated out):
     - [GATED] @ai4s/docking-core:covalent-dock: Missing required state 'reactive_residue_specified'
   ```
3. CLI Command: Added `/plugin audit` and `/plugin check-env <plugin-name>` to verify local physical binaries.

---

## 7. Migration & Rollout Plan

- **Phase 1 (Immediate)**: Isolate Scientific Type-Gating code in `feature/scientific-gating`, verify all 7 test suites, keep main clean.
- **Phase 2 (Stage 35 Completion)**: Merge manifest extension and load `@ai4s/bioclaw-docking` as the official test fixture for the Plugin System.
- **Phase 3 (Stage 36)**: Publish plugin development guidelines (`docs/plugin-dev-guide.md`) and package the 5 modular AI4S plugins.
