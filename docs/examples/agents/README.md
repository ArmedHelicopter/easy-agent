# Recommended expert agents (AI4S)

Canonical copies live in `.easy-agent/agents/` (tracked). This folder
mirrors every expert 1:1. Edit both when a definition changes.

Rules:

- `skillGroups` is a retrieval filter, not a prompt dump.
- Do not attach the catch-all group `scientific` to every expert.
- Do not recreate `bio-tools-expert` (it authorized 1000+ skills).
- Built-in `general-purpose` / `Explore` have no Skill tool.
- `scientific-reviewer` has **no** `skillGroups` and no Skill tool. It only
  audits expert reports (question fit, evidence, missing modality).
  After a `skillGroups` expert finishes, the main loop is held once until
  this reviewer runs. The hold does not replace physical type-gating.
- Docking via Vina must use `npx tsx src/services/scientific/runVinaCli.ts`.
  Success is a pose file on disk, not a spoken claim.

Experts: `docking-expert`, `protein-design-expert`, `drug-discovery`,
`genomics-expert`, `scrna-expert`, `neuroscience-expert`,
`academic-search`, `lab-automation`, `scientific-reviewer`.
