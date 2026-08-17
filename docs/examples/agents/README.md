# Recommended expert agents (AI4S)

Canonical copies live in `.easy-agent/agents/` (tracked). This folder
mirrors every expert 1:1. Edit both when a definition changes.

Rules:

- `skillGroups` is a retrieval filter, not a prompt dump.
- Do not attach the catch-all group `scientific` to every expert.
- Do not recreate `bio-tools-expert` (it authorized 1000+ skills).
- Built-in `general-purpose` / `Explore` have no Skill tool.

Experts: `docking-expert`, `protein-design-expert`, `drug-discovery`,
`genomics-expert`, `scrna-expert`, `neuroscience-expert`,
`academic-search`, `lab-automation`.
