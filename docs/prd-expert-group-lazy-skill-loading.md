# PRD: Expert Group Lazy Skill Loading

**Product**: Easy Agent  
**Feature**: Expert Group with Lazy Skill Loading  
**Version**: 0.1.0  
**Date**: 2026-08-12  
**Status**: Draft

---

## 1. Background and Problem Statement

### 1.1 Current Pain Point

Easy Agent loads all skills at startup and injects every skill's name and description into the system prompt of every agent on every turn. As the skill library grows, this creates three compounding problems:

- **Token overhead**: `systemPrompt.ts:151` calls `getModelVisibleSkills()` unconditionally, dumping all dynamic skills into every agent's context before the user types anything.
- **Selection accuracy cliff**: Research (arXiv 2601.04748) shows skill selection accuracy holds steady up to a critical library size, then collapses sharply — a phase transition, not a gradual degradation.
- **No scope isolation**: `skillTool.ts:100` calls the global `findSkill()`, so a sub-agent with `Skill` in its tool list can invoke any skill in the registry, regardless of what the agent was designed to do. `resolveAgentTools` filters Tool objects but cannot give a sub-agent a scoped slice of a single tool.

### 1.2 Proposed Solution

Introduce **skill groups** and **expert agents**. Each skill declares which group it belongs to. Each expert agent declares which groups it is authorized to use. When a sub-agent is spawned, it receives only the skills from its declared groups — both in its system prompt listing and in the `Skill` tool's lookup scope.

The main agent never sees individual skill descriptions. It only sees the expert agent catalog, routes the task to the right expert, and stays lean.

---

## 2. Goals

| Goal | Metric |
|------|--------|
| Reduce per-turn tool-description token overhead for the main agent | Main agent system prompt contains zero skill descriptions |
| Scope skill access per sub-agent | A sub-agent cannot invoke skills outside its declared groups |
| Maintain full backward compatibility | Ungrouped skills and agents without `skillGroups` behave identically to today |
| Minimal code change | All changes are additive; no existing interface is removed or renamed |

---

## 3. Non-Goals

- Lazy loading of skill file content from disk (skill bodies are still read at startup; this feature scopes visibility, not I/O)
- Automatic group inference (groups are declared by the skill author, not inferred by the system)
- Dynamic group membership changes at runtime
- Changes to the `academic-pipeline`, `deep-research`, or other skills

---

## 4. User Stories

**As a developer adding skills**, I want to tag my skill with a `group:` field in its SKILL.md frontmatter so that it is only available to expert agents that are authorized for that group.

**As a developer defining an expert agent**, I want to declare `skillGroups:` in my agent's frontmatter so that the agent's system prompt only lists the skills relevant to its role, and the `Skill` tool inside that agent only resolves those skills.

**As the main agent (LLM)**, I want to see a concise expert agent catalog without any skill descriptions, so I can route tasks without consuming tokens on skills I will never invoke directly.

**As an existing user with no groups configured**, I want the system to continue working exactly as before — no groups, no scoping, full skill access everywhere.

---

## 5. Functional Requirements

### 5.1 SKILL.md Frontmatter Extension

Add an optional `group` field to skill frontmatter. No existing field is changed.

```yaml
---
name: code-review
description: Review code for quality issues
group: code-quality        # new optional field
allowed-tools: Read,Grep,Glob
---
```

- `group` is a single string identifier (e.g. `code-quality`, `docs`, `testing`).
- Skills without `group` are considered **global skills** and continue to appear in the main agent's system prompt, unchanged from current behavior.
- `group` values are free-form; no registry or validation of group names is required in v0.1.

### 5.2 AgentDefinition Extension

Add an optional `skillGroups` field to `AgentDefinition`.

```typescript
export interface AgentDefinition {
  // existing fields unchanged...
  skillGroups?: string[];  // which skill groups this expert agent may access
}
```

- Agents without `skillGroups` behave identically to today (full skill access via the global registry).
- Agents with `skillGroups: []` (empty array) receive no skills.

### 5.3 Scoped Skill Registry Query

Add two new query functions to `src/services/skills/registry.ts`. No existing function is removed.

```typescript
// Returns only skills belonging to the given groups, excluding disableModelInvocation skills.
export function getSkillsByGroups(groups: string[]): Skill[];

// Returns only skills that have no group declared (global skills).
export function getGlobalSkills(): Skill[];
```

### 5.4 Scoped SkillTool Factory

Add a factory function to `src/tools/skillTool.ts`. The existing `skillTool` singleton is unchanged.

```typescript
// Returns a Skill tool variant whose findSkill lookup is restricted to the given groups.
// If groups is empty, the tool rejects all skill invocations with a clear error.
export function createScopedSkillTool(groups: string[]): Tool;
```

When a scoped skill tool receives a skill name that is not in its authorized groups, it returns:
```
Error: skill "<name>" is not available in this expert agent context.
Available skills: <comma-separated list of authorized skill names>.
```

### 5.5 Sub-Agent Tool Pool Injection

In `src/tools/agentTool.ts`, when building the tool pool for a sub-agent whose `AgentDefinition` has `skillGroups` set:

1. Build `allTools` as today.
2. Replace the global `skillTool` with `createScopedSkillTool(def.skillGroups)`.
3. Pass the modified pool to `runChildAgent`.

Agents without `skillGroups` continue to receive the global `skillTool`.

### 5.6 Sub-Agent System Prompt Skill Listing

In `src/agents/runAgent.ts`, when building the system prompt for a sub-agent with `skillGroups`:

- Append a `<system-reminder>` block listing only the skills from `getSkillsByGroups(def.skillGroups)`, formatted identically to `formatSkillsSystemReminder`.
- Do not include this block for agents without `skillGroups`.

For the main agent (`src/context/systemPrompt.ts`), change the skill listing call:

```typescript
// Before:
const skillsReminder = formatSkillsSystemReminder(getModelVisibleSkills());

// After:
const skillsReminder = formatSkillsSystemReminder(getGlobalSkills());
```

This means the main agent sees only ungrouped (global) skills — the same behavior as today for any skill that does not declare a group.

### 5.7 Frontmatter Parsing

In `src/services/skills/parseFrontmatter.ts`, extract `group` from raw frontmatter:

```typescript
export interface SkillFrontmatter {
  // existing fields unchanged...
  group?: string;  // new optional field
}
```

In `normalizeFrontmatter`, add:
```typescript
group: asString(raw["group"]),
```

In `src/types/types.ts`, propagate `group` to the `Skill` interface:
```typescript
export interface Skill {
  // existing fields unchanged...
  group?: string;
}
```

In `loadSkillsDir.ts`, pass `group` through when constructing the `Skill` object.

---

## 6. Agent Definition Format Extension

Expert agents are defined as `.md` files in `.easy-agent/agents/`, the same format as today. The new `skillGroups` frontmatter field is added:

```markdown
---
name: "code-quality"
description: "Review code for bugs, style, and quality. Use when the task involves code review, static analysis, or refactoring."
skillGroups:
  - "code-quality"
  - "linting"
tools: "Read,Grep,Glob,Skill"
---
You are a code quality expert sub-agent. Your job is to review code and identify issues.
Use the Skill tool to invoke any available code quality skill when relevant.
```

The `promptInjection.ts` guidance block for creating new agents should be updated to mention `skillGroups` as an optional frontmatter field.

---

## 7. Data Flow

### Before (current)

```
Startup
  └─ loadAllSkills() → global registry (all skills)
  └─ setSkills() → dynamic map

Main agent system prompt
  └─ getModelVisibleSkills() → ALL dynamic skills injected

Sub-agent spawned
  └─ allTools includes global skillTool
  └─ skillTool.call() → findSkill() → global registry (any skill)
```

### After (with groups)

```
Startup
  └─ loadAllSkills() → global registry (all skills, with group metadata)
  └─ setSkills() → dynamic map (unchanged)

Main agent system prompt
  └─ getGlobalSkills() → only ungrouped skills injected
  └─ Expert agent catalog listed via formatAgentsSystemReminder() (unchanged)

Sub-agent spawned (with skillGroups declared)
  └─ allTools: global skillTool replaced with createScopedSkillTool(def.skillGroups)
  └─ System prompt appended: formatSkillsSystemReminder(getSkillsByGroups(def.skillGroups))
  └─ scopedSkillTool.call() → looks up only in authorized groups

Sub-agent spawned (no skillGroups)
  └─ allTools: global skillTool (unchanged)
  └─ System prompt: no skill reminder appended (unchanged)
  └─ skillTool.call() → global registry (unchanged)
```

---

## 8. Files to Change

| File | Change Type | Scope |
|------|-------------|-------|
| `src/types/types.ts` | Add field | `SkillFrontmatter.group?: string`, `Skill.group?: string` |
| `src/services/skills/parseFrontmatter.ts` | Add field extraction | `normalizeFrontmatter` reads `raw["group"]` |
| `src/services/skills/loadSkillsDir.ts` | Pass through | `group` field in `Skill` construction |
| `src/services/skills/registry.ts` | Add functions | `getSkillsByGroups()`, `getGlobalSkills()` |
| `src/agents/types.ts` | Add field | `AgentDefinition.skillGroups?: string[]` |
| `src/agents/loadAgentsDir.ts` | Add field extraction | Parse `skillGroups` from agent frontmatter |
| `src/tools/skillTool.ts` | Add factory | `createScopedSkillTool(groups: string[]): Tool` |
| `src/tools/agentTool.ts` | Conditional swap | Replace `skillTool` with scoped version when `def.skillGroups` is set |
| `src/agents/runAgent.ts` | Conditional append | Append scoped skill reminder to sub-agent system prompt |
| `src/context/systemPrompt.ts` | Change query | `getModelVisibleSkills()` → `getGlobalSkills()` |
| `src/agents/promptInjection.ts` | Doc update | Mention `skillGroups` in agent creation template |

Total: ~120 lines of new or changed code across 11 files. All changes are additive.

---

## 9. Backward Compatibility

| Scenario | Behavior |
|----------|----------|
| Skill with no `group` field | Global skill; appears in main agent system prompt as today |
| Agent with no `skillGroups` field | Receives global `skillTool`; accesses all skills as today |
| Mixed environment (some grouped, some not) | Grouped skills invisible to main agent and ungrouped agents; ungrouped skills visible to everyone |
| Existing agent definitions (`.easy-agent/agents/*.md`) | No change required; continue to work without modification |

---

## 10. Limitations and Known Issues (v0.1)

- **Single group per skill**: each skill can only belong to one group. Multi-group membership is deferred to v0.2.
- **No group validation**: the system does not check whether a group name declared in `skillGroups` has any matching skills. An agent declaring a non-existent group gets an empty skill list silently.
- **Disk load not deferred**: skill file bodies are still read from disk at startup. This feature scopes context visibility; it does not reduce startup I/O.
- **No UI for group management**: groups are configured via SKILL.md frontmatter only. A management UI is out of scope.
- **Agent hot-reload**: adding `skillGroups` to an existing agent definition requires a restart to take effect (same as all other agent definition changes today).

---

## 11. Related Work

| Reference | Relevance |
|-----------|-----------|
| arXiv 2601.04748 — *When Single-Agent with Skills Replace Multi-Agent Systems* | Quantifies the phase-transition accuracy cliff that motivates this feature |
| arXiv 2604.21816 — *Tool Attention: Dynamic Tool Gating and Lazy Schema Loading* | MCP-level precedent: 95% token reduction via on-demand schema injection |
| arXiv 2606.19758 — *SIGMA: Skill-Incidence Graphs for Compositional Multi-Agent Design* | Formal framing of task-conditioned skill-agent binding; this PRD is a lightweight engineering instantiation of the same idea |
| pi-mcp-adapter (github.com/nicobailon/pi-mcp-adapter) | Existence proof that a ~200-token proxy replacing full schema injection is production-viable |
| Easy Agent `src/plugins/mcpApply.ts` | Existing hot-swap mechanism; the same diffing pattern could extend this feature in v0.2 |

---

## 12. Open Questions

1. Should `group` support a list (multi-group membership) in v0.1, or is single-group sufficient for the initial prototype?
2. Should the system warn at startup when an agent's `skillGroups` references a group with zero matching skills?
3. Should `getGlobalSkills()` include skills with no group, or should there be an explicit `global` group name to opt in?

---

## 13. Acceptance Criteria

- [ ] A skill with `group: code-quality` does not appear in the main agent's system prompt.
- [ ] A sub-agent with `skillGroups: ["code-quality"]` can invoke skills in the `code-quality` group via the `Skill` tool.
- [ ] A sub-agent with `skillGroups: ["code-quality"]` cannot invoke a skill in the `docs` group; the tool returns a clear error.
- [ ] An agent without `skillGroups` can still invoke all skills (global registry access unchanged).
- [ ] A skill without `group` continues to appear in the main agent's system prompt.
- [ ] No existing test breaks.
