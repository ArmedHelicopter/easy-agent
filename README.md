# Easy Agent

An open-source, terminal-native project to fully recreate the Claude Code experience from the ground up.

![](./public/img/banner.jpeg)

Easy Agent is a long-horizon engineering project focused on rebuilding a complete local agentic coding system in TypeScript and Node.js. The goal is not to publish isolated demos, but to incrementally construct a production-style coding agent with a clean architecture, strong safety boundaries, multi-turn orchestration, local tool execution, and the extensibility required for a full Claude Code-class developer experience.

This repository is the open-source implementation track of that effort. Full documentation will be added over time. For now, this README focuses on the project itself: what it aims to become, how it is structured, and where implementation currently stands.

> Chinese version: see [README.zh-CN.md](./README.zh-CN.md)

## Vision

Easy Agent aims to become a serious open-source recreation of a modern local coding agent system.

Core goals:

- Fully recreate the Claude Code-style workflow in an open-source codebase
- Keep the architecture layered, explicit, and extensible
- Prioritize real engineering systems over toy examples
- Evolve incrementally toward a complete local Agent CLI
- Preserve a stable path toward persistence, compaction, MCP, skills, sandboxing, sub-agents, multi-agent collaboration, multimodal input, plugins, and packaging

## Project Status

**Current stage:** Stage 36 — Packaging, publishing, and documentation, in progress

The implementation track has completed through Stage 35, including the CLI, streaming communication, tool execution, terminal UI, session orchestration, context management, MCP, skills, sandboxing, sub-agents, background execution, Agent Teams, hooks, output styles, user commands, rendering upgrades, unified configuration, file history, resilience, headless print mode, classifier-driven Auto Mode, multi-provider streaming, the core-tool expansion for Web, MultiEdit, MCP resources, and PowerShell, multimodal image input, the expanded built-in command set, and Extended Thinking controls and display, and the plugin system and marketplace. Stage 36 is the current area: packaging, publishing, and documentation.

The single-file `step/` snapshots now cover Stages 1–35, so the completed implementation chapters can be studied from focused standalone files as well as from the main source tree.

Easy Agent should currently be understood as a serious open-source rebuild in progress rather than a finished end-user product.

## Architecture

Easy Agent is being built around a five-layer architecture:

```text
+---------------------------------------------------+
| 1. Interaction Layer                              |
|    Terminal UI, input handling, rendering         |
+---------------------------------------------------+
| 2. Orchestration Layer                            |
|    Multi-turn session flow, usage, commands       |
+---------------------------------------------------+
| 3. Core Agentic Loop                              |
|    Reason -> tool call -> observe -> continue     |
+---------------------------------------------------+
| 4. Tooling Layer                                  |
|    File, shell, search, web, MCP, local actions   |
+---------------------------------------------------+
| 5. Model Communication Layer                      |
|    Provider profiles and streaming LLM I/O        |
+---------------------------------------------------+
```

This separation makes the system easier to evolve:

- the **communication layer** handles provider selection, request translation, and streaming model I/O
- the **tool layer** exposes actionable capabilities
- the **agentic loop** drives single-turn autonomous execution
- the **orchestration layer** manages multi-turn state and control flow
- the **interaction layer** turns the runtime into a usable terminal product

## Repository Layout

```text
easy-agent/
├── src/
│   ├── entrypoint/      # CLI bootstrap
│   ├── ui/              # React/Ink terminal interface
│   ├── core/            # agentic loop and query orchestration
│   ├── agents/          # sub-agent definitions, registry, and runners
│   ├── tools/           # local tools and tool registry
│   ├── services/        # provider API, MCP, and skills services
│   ├── permissions/     # permission and safety controls
│   ├── context/         # system prompt and context management
│   ├── sandbox/         # Bash sandbox profiles and wrapping
│   ├── session/         # session persistence and history
│   ├── state/           # UI/runtime stores for tasks, todos, agents
│   ├── types/           # shared domain types
│   └── utils/           # env, config, logging, helpers
├── package.json
├── tsconfig.json
├── README.md
└── README.zh-CN.md
```

## Roadmap and Progress

The project follows a 37-phase roadmap designed to recreate the full Claude Code-style system progressively.

| Phase | Area | Core Code | Status |
|---|---|---|---:|
| 0 | Project scaffold | `planned in step series` | ✅ Done |
| 1 | LLM communication layer | [`step/step1.js`](./step/step1.js) | ✅ Done |
| 2 | React/Ink terminal UI | [`step/step2.js`](./step/step2.js) | ✅ Done |
| 3 | Tool interface and first tool | [`step/step3.js`](./step/step3.js) | ✅ Done |
| 4 | Core agentic loop | [`step/step4.js`](./step/step4.js) | ✅ Done |
| 5 | Complete core toolset | [`step/step5.js`](./step/step5.js) | ✅ Done |
| 6 | System prompt and context engineering | [`step/step6.js`](./step/step6.js) | ✅ Done |
| 7 | Permission control system | [`step/step7.js`](./step/step7.js) | ✅ Done |
| 8 | QueryEngine multi-turn orchestration | [`step/step8.js`](./step/step8.js) | ✅ Done |
| 9 | Session persistence and restore | [`step/step9.js`](./step/step9.js) | ✅ Done |
| 10 | Project memory system | [`step/step10.js`](./step/step10.js) | ✅ Done |
| 11 | Context compaction | [`step/step11.js`](./step/step11.js) | ✅ Done |
| 12 | Fine-grained token budget management | [`step/step12.js`](./step/step12.js) | ✅ Done |
| 13 | Plan mode | [`step/step13.js`](./step/step13.js) | ✅ Done |
| 14 | TodoWrite session task tracking | [`step/step14.js`](./step/step14.js) | ✅ Done |
| 15 | Task management system (V2) | [`step/step15.js`](./step/step15.js) | ✅ Done |
| 16 | MCP protocol support | [`step/step16.js`](./step/step16.js) | ✅ Done |
| 17 | Skills system | [`step/step17.js`](./step/step17.js) | ✅ Done |
| 18 | Sandbox | [`step/step18.js`](./step/step18.js) | ✅ Done |
| 19 | Sub-Agent and agent definitions | [`step/step19.js`](./step/step19.js) | ✅ Done |
| 20 | Background agents and worktree isolation | [`step/step20.js`](./step/step20.js) | ✅ Done |
| 21 | Agent Teams / multi-agent collaboration | [`step/step21.js`](./step/step21.js) | ✅ Done |
| 22 | Hooks lifecycle system | [`step/step22.js`](./step/step22.js) | ✅ Done |
| 23 | Output styles and user commands | [`step/step23.js`](./step/step23.js) | ✅ Done |
| 24 | Rendering experience upgrades | [`step/step24.js`](./step/step24.js) | ✅ Done |
| 25 | Configuration system improvements | [`step/step25.js`](./step/step25.js) | ✅ Done |
| 26 | File history and rollback | [`step/step26.js`](./step/step26.js) | ✅ Done |
| 27 | Error handling and resilience | [`step/step27.js`](./step/step27.js) | ✅ Done |
| 28 | Pipe mode / non-interactive execution | [`step/step28.js`](./step/step28.js) | ✅ Done |
| 29 | Auto mode classifier | [`step/step29.js`](./step/step29.js) | ✅ Done |
| 30 | Multi-provider support | [`step/step30.js`](./step/step30.js) | ✅ Done |
| 31 | Core tool expansion: Web, MultiEdit, MCP resources, PowerShell | [`step/step31.js`](./step/step31.js) | ✅ Done |
| 32 | Multimodal input: images and screenshots | [`step/step32.js`](./step/step32.js) | ✅ Done |
| 33 | Built-in command completion | [`step/step33.js`](./step/step33.js) | ✅ Done |
| 34 | Extended Thinking control and display | [`step/step34.js`](./step/step34.js) | ✅ Done |
| 35 | Plugins and marketplace | [`step/step35.js`](./step/step35.js) | ✅ Done |
| 36 | Packaging, publishing, and documentation | `in progress` | ⏳ In progress |

The [`easy-agent/step/`](./step/) directory contains tutorial-friendly milestone code, so each completed chapter is directly learnable and reproducible from a focused single file.

Current implementation notes:

- Stage 33 is complete in source, article track, and the step snapshot series.
- Stage 34 is complete with three-state thinking controls, provider-aware requests and events, safe history replay, effort controls, and folded terminal display.
- Stage 35 is complete with the plugin system, marketplace, and skills-to-plugins migration.
- Stage 36 (packaging, publishing, and documentation) is in progress.

## What Easy Agent Is — and Is Not

**Easy Agent is:**
- an open-source recreation project
- a systems-engineering effort
- a long-term implementation of a local coding agent
- a public codebase evolving toward a full Claude Code-class CLI

**Easy Agent is not:**
- a one-file demo
- a prompt-only wrapper around an API
- a finished product today
- a public mirror of any private course material

## Getting Started

### Requirements

- Node.js 22+
- npm
- Access to at least one supported model provider: Anthropic, OpenAI-compatible APIs, Gemini, or a local OpenAI-compatible endpoint such as Ollama

### Model Providers

Easy Agent supports multiple providers by default. Anthropic model names still work directly, while OpenAI-compatible and Gemini models are configured as named profiles in `settings.json` and selected with `--model` or `/model`.

Example user or project settings:

```json
{
  "defaultModel": "gpt",
  "models": {
    "gpt": {
      "protocol": "openai-chat",
      "model": "gpt-5.1",
      "baseURL": "https://api.openai.com/v1",
      "apiKey": "${OPENAI_API_KEY}"
    },
    "gemini": {
      "protocol": "gemini",
      "model": "gemini-2.5-pro",
      "apiKey": "${GEMINI_API_KEY}"
    },
    "ollama": {
      "protocol": "openai-chat",
      "model": "qwen2.5-coder",
      "baseURL": "http://localhost:11434/v1"
    }
  }
}
```

Common environment variables:

- `ANTHROPIC_AUTH_TOKEN` — Anthropic API token for raw Claude model names
- `ANTHROPIC_BASE_URL` — optional Anthropic-compatible API base URL
- `ANTHROPIC_MODEL` — legacy/default raw Anthropic model name
- `OPENAI_API_KEY` — OpenAI-compatible API key used by `${OPENAI_API_KEY}` profiles
- `GEMINI_API_KEY` — Gemini API key used by `${GEMINI_API_KEY}` profiles
- `WEB_SEARCH_API_KEY` — optional web search provider key

### Install

```bash
npm install
```

### Development

```bash
npm run dev
```

### Build

```bash
npm run build
npm start
```

### Example CLI Options

```bash
agent --help
agent --model claude-sonnet-4-20250514
agent --model gpt
agent --model gemini
echo "summarize this repo" | agent --print --output-format json
agent --plan
agent --auto
agent --dump-system-prompt
```

## 🧪 AI for Science (AI4S): Structure-Based Drug Discovery & Scientific Gating

Easy Agent features a **Deterministic Precondition Type-Gating System** specifically engineered for computational chemistry, structural biology, and bioinformatics workflows.

### Why Scientific Gating?
In scientific tool routing, generic LLM semantic matching frequently causes catastrophic physical failures:
- **Blind vs. Targeted Docking**: Calling AutoDock Vina without a defined binding pocket box produces arbitrary coordinate artifacts.
- **Crystal vs. Predicted Structures**: Running MM-GBSA free energy rescoring on unrefined AlphaFold models causes severe steric clash blowups.
- **Covalent vs. Non-Covalent**: Standard scoring functions cannot model covalent linkage chemistry without explicit warhead specification.

### The 5-Predicate Formal Type Checker
Before each reasoning turn, candidate tools are filtered by a deterministic solver checking 5 physical predicate types:
1. `accepts`: Modality and format matching (`pdb_experimental`, `sdf_3d`, `pdbqt`, `smiles_2d`).
2. `scale`: Physical limits with soft warning boundaries (e.g., ligand rotatable bonds $\le 12$, resolution $\le 3.5\text{ Å}$).
3. `requires_tag`: Experimental provenance matching (`provenance: "experimental"` vs `"predicted"`).
4. `requires_state`: Accumulated pipeline prerequisites (`pocket_defined`, `charges_assigned`).
5. `excludes`: Invariant conflicts (`excludes: { binding_mode: ["covalent"] }`).

### Molecular Docking Workflow Example

```text
[Turn 1: Raw 2D SMILES + 2.6Å Crystal PDB]
  ├── Input Inspector ➔ Extracts 2.6Å resolution, Mg²⁺ cofactor, 2D coordinates
  ├── Gating Solver   ➔ Blocks AutoDock Vina (needs PDBQT & pocket), activates DiffDock & RDKit
  └── Action          ➔ RDKit generates 3D conformer, Fpocket computes pocket box

[Turn 2: 3D SDF Conformer + Pocket Box Defined]
  ├── State Machine   ➔ Adds 'pocket_defined' and 'sdf_3d' to session
  ├── Gating Solver   ➔ Blocks Vina (lacks Gasteiger charges & PDBQT format)
  └── Action          ➔ Prepares PDBQT receptor and ligand coordinates

[Turn 3: PDBQT Conformer + Pocket Defined]
  ├── Gating Solver   ➔ AutoDock Vina DYNAMICALLY ACTIVATED (all preconditions met)
  ├── Execution       ➔ Vina grid docking computes binding affinity (-8.4 kcal/mol)
  └── Downstream      ➔ MM-GBSA rescoring activates for final free energy estimation
```

### Reproducing Scientific Benchmarks

```bash
# 1. Production docking gating: 15 tasks on real PDB/SDF/PDBQT + live registry
#    The old 25-tool simulator (89.2% search-space claim) is
#    tests/unit/docking-gating-simulator.test.ts and is not a production metric.
#    Production routing is also covered by:
#      npm run test:skill-routing
#      npm run test:skill-budget
npm run test:docking-gating

# 2. Real physical file ingestion test (parses 1M17 crystal PDB, AF2 model, SDF, PDBQT)
npm run test:real-scientific

# 3. Scientific plugin loading, scoped expert agents, and audit channel provenance
npm run test:plugin-gating
```


## Near-Term Priorities

The next major milestones are:

1. close packaging, publishing, and documentation work in Stage 36
2. complete the remaining acceptance and release checks across the implementation track

## Working in this repository

- Document map: [docs/README.md](docs/README.md)
- Lab collaboration rules: [docs/COLLABORATION.md](docs/COLLABORATION.md)
- Expert agents (tracked): `.easy-agent/agents/` — mirrored in `docs/examples/agents/`

## Contribution Policy

Core runtime work is lab-first. Please open an issue before sending a large PR.

Cleaning ~1800 community skill cards (overlay only, do not edit community `SKILL.md`) is explicitly welcome. See [#1](https://github.com/ArmedHelicopter/easy-agent/issues/1).

Chinese speakers should write issues, commits, and PRs in Chinese. Non-Chinese speakers should use English.

Do not add Claude Code, ChatGPT, Copilot, Cursor, Grok, Gemini, or other agents to contributor lists or `Co-authored-by` trailers.

Lab workflow: [docs/COLLABORATION.md](docs/COLLABORATION.md).

## License

MIT
