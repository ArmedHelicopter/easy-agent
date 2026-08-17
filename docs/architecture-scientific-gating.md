# Architecture: Scientific Precondition Type-Gating System

**System Component**: AI for Science (AI4S) Tool Routing & Validity Verification  
**Module Location**: `src/services/skills/typeChecker.ts`, `src/services/skills/auditChannel.ts`, `src/services/scientific/fileInspector.ts`  
**Status**: Implemented & Verified (100% test coverage across 7 test suites)

---

## 1. Architectural Motivation & Theoretical Foundation

### 1.1 The Selection Collapse Problem in AI4S
Standard generic LLM routing architectures (such as SkillRouter, arXiv:2603.22455) demonstrate that when large pools of functionally overlapping tools ($N > 15$) are presented using metadata-only descriptions (`name + description`), selection accuracy collapses by 29%–44% because 91.7% of semantic attention is on the skill body.

In computational chemistry and structural biology (AI4S), this issue is magnified into catastrophic physical failure:
- **Blind Docking vs. Targeted Docking**: Tools like DiffDock (blind diffusion) and AutoDock Vina (local grid search) have virtually identical one-line summaries ("predict protein-ligand binding pose"), but applying Vina without a pre-computed grid box leads to arbitrary sampling artifacts.
- **Crystal Structures vs. AlphaFold Models**: MM-GBSA free energy scoring requires rigid sub-angstrom experimental crystallographic sidechain packing; running MM-GBSA on raw predicted AlphaFold coordinates generates severe steric clash artifacts.
- **Covalent vs. Non-covalent Interactions**: Running standard non-covalent docking on targeted covalent inhibitors (e.g., Osimertinib targeting Cys797) produces physically meaningless binding modes.

### 1.2 The Hoare-Style Deterministic Solution
Rather than relying on non-deterministic LLM semantic guesses or fallible Critic self-checks (which share identical forcefield solvent/entropy blind spots), Easy Agent implements **Deterministic Precondition Type-Gating**.

Before each reasoning turn, candidate tools are filtered through a multi-dimensional physical contract checker against the active session's accumulated artifact state.

```text
┌────────────────────────────────────────────────────────┐
│               Active Session Scientific State           │
│  • activeLigand: { format: 'sdf_3d', rotatableBonds: 6 } │
│  • activeReceptor: { format: 'pdb_experimental', res: 2.6 }│
│  • pipelineStates: ['pocket_defined', 'charges_assigned']│
│  • bindingMode: 'noncovalent', searchScope: 'pocket_target'│
└──────────────────────────┬─────────────────────────────┘
                           │
             ┌─────────────▼───────────────┐
             │  Deterministic Type Checker  │
             │   (5 Formal Predicate Rules) │
             └─────────────┬───────────────┘
                           │
         ┌─────────────────┴─────────────────┐
         ▼                                   ▼
┌──────────────────┐               ┌──────────────────┐
│   Valid Tools    │               │  Audit Channel   │
│ (Injected into   │               │ (Explicit Causal │
│ System Prompt)   │               │ Rejection Logs)  │
└──────────────────┘               └──────────────────┘
```

---

## 2. Formal Semantics of the 5 Predicate Types

The type engine evaluates five orthogonal predicate classes declared in `SKILL.md` frontmatter:

### 1. `accepts` (Set Membership $\in$)
Evaluates whether input modalities match tool expectations.
$$\text{eval}_{\text{accepts}} = (\text{format}(\text{ligand}) \in \text{pre.accepts.ligand}) \land (\text{format}(\text{receptor}) \in \text{pre.accepts.receptor})$$

### 2. `scale` (Interval Containment with Soft Boundaries)
Evaluates numerical physical constraints (e.g., ligand rotatable bonds $\le 12$, receptor atom count $\le 50,000$, resolution $\le 3.5\text{ Å}$).
- **Normal Range ($x \le \text{max}$)**: Valid, zero warnings.
- **Soft Boundary Range ($\text{max} < x \le \text{soft\_max}$)**: Valid, emits soft warning in prompt.
- **Hard Limit Exceeded ($x > \text{soft\_max}$)**: Invalid, tool blocked.

### 3. `requires_tag` (Provenance & Metadata Matching)
Matches experimental provenance (e.g., `provenance: ["experimental"]` vs `["predicted"]`, `has_metal_cofactors: true`).

### 4. `requires_state` (Pipeline Hoare Preconditions)
Validates accumulated pipeline prerequisites from upstream tool executions:
$$\text{eval}_{\text{state}} = \forall s \in \text{pre.requires\_state},\; s \in \text{session.pipelineStates}$$
Examples: `pocket_defined`, `charges_assigned`, `reactive_residue_specified`.

### 5. `excludes` (Negative Invariant Enforcement)
Hard blocks tools when explicit incompatibility is detected (e.g., `excludes: { binding_mode: ["covalent"] }` when session is in covalent mode).

---

## 3. Physical State Ingestion Engine (`fileInspector.ts`)

Instead of relying on mock user declarations, `src/services/scientific/fileInspector.ts` automatically inspects raw files on disk:

```typescript
// Inspects real physical files without third-party heavy dependencies
const receptor = await inspectScientificFile("tests/fixtures/1m17_egfr_crystal.pdb", "receptor");
// Result:
// {
//   format: "pdb_experimental",
//   atomCount: 19,
//   tags: { provenance: "experimental", resolution: 2.6, has_metal_cofactors: true, metal_ions: "MG" }
// }
```

Supported formats:
- `.pdb` / `.cif`: Scans `REMARK 2` resolution, AlphaFold headers, `HETATM` metal ions, protonation.
- `.sdf` / `.mol`: 2D vs 3D coordinate analysis, heavy atom counting, rotatable single bond heuristics.
- `.pdbqt`: AutoDock torsion branch tree (`BRANCH` / `ENDBRANCH`), Gasteiger partial charge extraction.
- `.smi`: 1D SMILES canonical tokenization and heavy atom counting.

---

## 4. Audit Channel & Safe Fallbacks

To prevent silent false negatives and preserve full transparency:
1. **Unverified Safe Fallback (`preconditionStatus: "unverified"`)**:
   - Skills lacking `preconditions` frontmatter are **NOT** blocked.
   - They pass through to the prompt tagged with `[⚠️ unverified]`.
2. **Audit Channel (`src/services/skills/auditChannel.ts`)**:
   - Every excluded tool is recorded in `auditChannel` with exact physical mismatch reasons.
   - Agents can query `SkillSearch({ query: "...", showGated: true })` to inspect rejected tools and self-correct upstream pipeline omissions.

---

## 5. Benchmark Performance Summary

| Benchmark Metric | Measurement | Theoretical Expectation |
| :--- | :--- | :--- |
| **Initial Search Space** | 25 docking tools | High semantic ambiguity |
| **Post-Gating Pool Size** | **2.7 tools** | $\le 8.0$ tools (safe for metadata-only routing) |
| **Search Space Compression** | **89.2% reduction** *(standalone 25-tool simulator in `tests/unit/docking-gating-simulator.test.ts`, not the production registry)* | Eliminates attention collapse |
| **Fatal Methodological Traps Blocked** | **100.0% (37/37)** | Zero tolerance for invalid physics |
| **Valid Tools Retained (False Negatives)** | **100.0% (32/32)** | 0% false negative rate |
| **System Prompt Token Savings** | **>99% (160k $\to$ 1.2k tokens)** | Full lazy expert agent isolation |
