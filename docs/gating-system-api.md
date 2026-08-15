# Scientific Precondition Gating API Reference

This document provides the complete API reference for Easy Agent's scientific precondition type-gating engine, physical state machine, and audit diagnostics channel.

---

## 1. Core Types (`src/services/skills/types/scientificTypes.ts`)

### `ScientificPreconditions`
Declared in `SKILL.md` frontmatter or plugin manifests:

```typescript
export interface ScientificPreconditions {
  contract_version?: string;
  category?: string;
  search_scope?: ("blind" | "pocket_targeted" | "all_atom")[];
  confidence?: "gold_standard" | "benchmark_tested" | "experimental" | "unverified";
  
  accepts?: {
    ligand?: string[];
    receptor?: string[];
    sequence?: string[];
    alignment?: string[];
    reactants?: string[];
    [key: string]: string[] | undefined;
  };
  
  scale?: Record<string, ScaleBound>;
  requires_tag?: Record<string, Record<string, any>>;
  requires_state?: string[];
  excludes?: {
    binding_mode?: string[];
    cofactors?: string[];
    [key: string]: string[] | undefined;
  };
}
```

### `ScaleBound`
Interval constraint with optional soft warning boundary:

```typescript
export interface ScaleBound {
  min?: number;
  max?: number;
  soft_min?: number;
  soft_max?: number;
  unit?: string;
}
```

---

## 2. Type Checker API (`src/services/skills/typeChecker.ts`)

### `evaluateSkillPreconditions(skill: Skill, state?: SessionScientificState): TypeCheckResult`

Evaluates all 5 predicate rules against the active session state.

```typescript
import { evaluateSkillPreconditions } from "easy-agent/services/skills/typeChecker.js";

const result = evaluateSkillPreconditions(skill, sessionState);
if (!result.isValid) {
  console.log("Skill blocked:", result.rejectionReasons);
}
if (result.softWarnings.length > 0) {
  console.log("Warnings emitted:", result.softWarnings);
}
```

**Return Shape (`TypeCheckResult`)**:
- `isValid: boolean` — True if all predicates pass or are soft warnings.
- `status: "valid" | "unverified" | "rejected"`
- `rejectionReasons: string[]` — Human and model-readable physical mismatch explanations.
- `softWarnings: string[]` — Advisory messages (e.g. soft max scale bounds).

---

## 3. Audit Channel API (`src/services/skills/auditChannel.ts`)

The `auditChannel` singleton preserves structured rejection records to prevent false negatives and support debugging.

```typescript
import { auditChannel } from "easy-agent/services/skills/auditChannel.js";

// Record an exclusion (called automatically by registry.getGatedSkills)
auditChannel.recordRejection(typeCheckResult, sessionState, pluginId);

// Query audit records
const allRecords = auditChannel.getRecords();
const vinaRecord = auditChannel.getRecord("autodock-vina");

// Format text summary for LLM prompt or CLI diagnostics
const summary = auditChannel.formatAuditSummary();
console.log(summary);

// Clear audit trail
auditChannel.clear();
```

---

## 4. Physical File Inspector API (`src/services/scientific/fileInspector.ts`)

Directly parses physical files on disk to populate `ArtifactDescriptor` records in the state machine without third-party dependencies:

```typescript
import { inspectScientificFile } from "easy-agent/services/scientific/fileInspector.js";

const receptor = await inspectScientificFile("path/to/protein.pdb", "receptor");
// Returns:
// {
//   id: "protein",
//   kind: "receptor",
//   format: "pdb_experimental",
//   atomCount: 2450,
//   tags: { provenance: "experimental", resolution: 2.1, has_metal_cofactors: true }
// }
```

Supported Formats:
- `.pdb` / `.cif` (X-ray resolution, AlphaFold headers, HETATM metal ions)
- `.sdf` / `.mol` (2D vs 3D, rotatable bond count, heavy atom count)
- `.pdbqt` (AutoDock BRANCH trees, Gasteiger charges)
- `.smi` (SMILES heavy atom count and rotatable chain estimation)
- `.mol2` (Tripos atom block parsing)
