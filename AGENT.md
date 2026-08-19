# AGENT.md

This file provides guidance to AI agents when working with code in this repository.

## What this project is

Easy Agent is a **terminal-native agentic coding CLI** (published as the `agent` binary) that aims to recreate Claude Code from scratch in TypeScript / Node.js.

- Runtime: Node 22+, ESM, strict TS, target ES2022, JSX `react-jsx`
- TUI: React 19 + Ink 7 (no web framework)
- Package manager: **npm** (`package-lock.json` is canonical — no pnpm/yarn/bun lockfiles)
- Single-package repo (no monorepo)

The code is organized into five broad layers:

1. **Interaction** — Ink/React terminal UI (`src/ui/`)
2. **Orchestration** — multi-turn session flow, slash commands, usage/state (`src/commands/`, `src/session/`, parts of `src/core/`)
3. **Agentic loop** — reason → tool call → observe (`src/core/`, `src/agents/`)
4. **Tooling** — file/shell/search/web/MCP/local tools with permissions and sandboxing (`src/tools/`, `src/permissions/`, `src/sandbox/`, `src/services/mcp/`)
5. **Model communication** — provider profiles and streaming LLM I/O over `llm-bridge` (`src/services/api/`)

The numbered roadmap is currently **Stage 36 in progress / Stage 35 implemented**.

This fork's lab track is **AI4S skill routing** on `feat/ai4s-skill-routing`: expert groups, 50/20 caps, body retrieval, contrast cards, and scientific gating. See `docs/README.md`.

## Commands

- **Test:** `npm test` runs the deterministic unit suite under `tests/unit/` (node:test via `tsx --test`). `npm run test:integration` runs `tests/integration/`; `npm run test:all` runs both.
- **Typecheck:** `npm run typecheck` → `tsc --noEmit`
- **Lint / format:** `npm run lint` (ESLint), `npm run format` / `npm run format:check` (Prettier)
- **Build:** `npm run build` → `tsc` (outputs `dist/`)
- **Dev (no rebuild needed):** `npm run dev` → `tsx src/entrypoint/cli.ts`
- **Start built binary:** `npm start` → `node dist/entrypoint/cli.js`
- **Stage smokes:** `npm run test:stage20` … `test:stage35`
- **Domain smokes:** `test:queryengine`, `test:providerstream`, `test:notices`, `test:streaming`, `test:tasks`, `test:mcp`, `test:skills`, `test:sandbox`, `test:agents`, `test:filehistory`, `test:resilience`
- **AI4S smokes:** `test:skill-budget`, `test:skill-routing`, `test:docking-gating`, `test:real-scientific`
- **Stage 24 UI sub-suites:** `test:stage24-md`, `…-clear`, `…-ui`, `…-ask`, `…-transcript`, `…-perm`, `…-stream`, `…-input`, `…-group`, `…-statusline`, `…-command` (Ink/React smokes — run via `tsx`, not CI-asserted)
- **Smoke aliases:** `npm run smoke:sandbox`, `npm run smoke:bash-sandbox`

For a smoke script not exposed as an npm script, run it directly with `npx tsx path/to/script.ts`.

CI (`.github/workflows/ci.yml`) runs `npm ci` → `typecheck` → `lint` → `build` → `test` on push to `main` and on PRs.

### Test layout

Tests live under `tests/` (never under `src/`, so they don't leak into the `dist/` build):

- `tests/unit/` — deterministic unit tests (node:test)
- `tests/integration/` — integration tests using real git/bash/MCP/fixtures (node:test)
- `tests/ui-smoke/` — Ink/React rendering smokes, run directly with `tsx` (manual eyeball, not CI-asserted)
- `tests/fixtures/` — shared PDB/SDF/SMILES files and `__golden__/*.golden.txt`
- `tests/tools/` — non-test helper scripts (`migrate-skills-to-plugins.ts`, `verify-plugin-compat.ts`, `verify-multi-protocol.ts`)

## Gotchas

- **Two similar-looking config dirs are distinct:**
  - `.claude/` (`skills/`, `agents/`, `commands/`) — Claude Code integration config
  - `.easy-agent/` (`skills/`, `agents/`, `commands/`, `settings.json`) — Easy Agent's own runtime config
  Do not merge them or move files between them.
  `.easy-agent/agents/` is tracked. `.easy-agent/skills/` (the 1800+ dump) is not.
- **Do not edit community `SKILL.md` files.** Group remaps, contrast, contracts, and cleaned cards live in `src/services/skills/overlays/`.
- **Main agent must not invoke scientific skills.** Experts declare `skillGroups`. Never recreate `bio-tools-expert`. Sub-agent access ≤50, listing ≤20. After a scientific expert returns, `scientific-reviewer` must audit the report before the claim is treated as settled (one Stop hold). Reviewer does not replace physical type-gating. Vina docks go through `src/services/scientific/runVinaCli.ts`; success is a pose file on disk.
- **89.2% search-space compression is a simulator number** (`tests/unit/docking-gating-simulator.test.ts`), not a production metric.
- **`step/` is intentional tutorial code**, not a build artifact. It holds milestone snapshots (`step1.js` … `step34.js`) that mirror implementation stages; do not delete or clean it up.
- **`dist/` and `node_modules/` are git-ignored** (`.gitignore`), not tracked. Rebuilding with `npm run build` regenerates `dist/`; this is expected and the output stays untracked.
- **Secrets/config caution:** `.env` and `.easy-agent/settings.json` may contain local provider settings or secret-looking values. Do not copy token values into docs or output.
- **Lab workflow** is `docs/COLLABORATION.md`. Doc map is `docs/README.md`. Chinese speakers write issues / commits / PRs in Chinese; others use English. Do not add Claude Code, ChatGPT, or other agents to contributor lists or `Co-authored-by`.
- **1800-card catalog wash** is welcome as a standalone overlay job ([#1](https://github.com/ArmedHelicopter/easy-agent/issues/1)). Do not burn it inside an interactive agent session.
- **Multi-provider model config** lives in user/project `settings.json`:
  - Anthropic provider names pass through directly
  - Other providers use `protocol` + `baseURL` + `${ENV_VAR}` interpolation for API keys
  - Relevant env vars: `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `WEB_SEARCH_API_KEY`
- **Notable CLI flags:** `--print` (headless JSON output), `--plan`, `--auto`, `--dump-system-prompt`, `--model <name-or-profile>`.
