# Project: easy-agent 41-Defect Systematic Remediation & Verification

## Close-out plan (this is the only plan)

There is **no Gate R\* spec** in this repo. `PROJECT.md` milestones are M0–M6.
R1–R4 are just defect buckets. Finish remaining code, mark inventory honestly,
run the existing suites. Do not invent extra audit gates.

| Remaining item | Action |
|----------------|--------|
| DEF-11, 13–15, 17–19 | Already in code; confirm with tests and mark DONE |
| DEF-16 | Wire PowerShell sandbox + plan/auto read-only gating |
| DEF-20 | Path prefix match must not accept sibling names |
| DEF-12 | E2E already imports `src/` (thin adapters only) — mark DONE |
| M2 / M4 / M6 | Update status after the above; M5 coverage matrix stays aspirational |

## Architecture
`easy-agent` is an extensible, multi-agent AI runtime with support for terminal UI, MCP servers, sandboxed tool execution, skill dependency DAGs, RBAC policies, and telemetry tracing.

### Core Subsystems & Data Flow
1. **Core Agentic Loop & Permissions** (`src/core/`, `src/permissions/`): Manages tool call resolution, RBAC policy enforcement, Pre/PostToolUse hooks, and safe tool dispatch.
2. **MCP Ecosystem & Reconnect FSM** (`src/services/mcp/`): Handles Stdio/SSE MCP client lifecycle, tool enumeration, resilient reconnect state machine, listener cleanup, and process tree termination.
3. **Sandbox & Isolation Engine** (`src/sandbox/`, `src/tools/`): Implements AST bash/powershell parsing, environment variable scrubbing, platform-specific sandboxing (Linux Bubblewrap, macOS Seatbelt, Windows Token/JobObject), and safe command wrapping.
4. **State, Session & Concurrency Management** (`src/state/`, `src/session/`): Atomic filesystem-backed task stores, DAG cycle detection, async subagent lifecycle pools, session transcript integrity.
5. **Cross-Platform Runtime & UI** (`src/tools/`, `src/entrypoint/`, `src/ui/`): Windows/Linux/macOS path/shell compatibility, EPIPE stream handling, terminal raw mode crash recovery, Unicode surrogate safety.
6. **E2E & Adversarial Test Infrastructure** (`tests/unit/`, `tests/integration/`, `tests/adversarial/`, `tests/e2e/`): Multi-tier test harness validating true `src/` modules without mock mirror classes.

---

## Feature Inventory (41 Defects: DEF-01 to DEF-41)

| # | Defect ID | Description | Affected Modules | Target Milestone | Status |
|---|-----------|-------------|------------------|------------------|--------|
| 1 | DEF-01 | MCP Reconnect FSM self-cancellation in cleanup() causing infinite retry loop | `src/services/mcp/client.ts`, `reconnect.ts` | R1 | DONE |
| 2 | DEF-02 | Skill DAG gating bypass due to undefined availableSkills/availableTools in context | `src/tools/skillTool.ts`, `services/skills/preconditions.ts` | R1 | DONE |
| 3 | DEF-03 | Headless daemon NDJSON stream loss on partial writes due to offset advancement | `src/entrypoint/headless.ts` | R1 | DONE |
| 4 | DEF-04 | RBAC disconnected from live tool loop in checkPermission | `src/permissions/permissions.ts`, `rbac.ts` | R1 | DONE |
| 5 | DEF-05 | Windows token sandbox placebo & unused ACL array definition | `src/sandbox/drivers/windowsToken.ts` | R1 | DONE |
| 6 | DEF-06 | WebFetch SSRF IPv6 translation bypass (NAT64 64:ff9b::/96, 6to4 2002::/16) | `src/tools/webFetch/urlValidation.ts` | R1 | DONE |
| 7 | DEF-07 | Plugin supply chain embedded self-signed public key verification bypass | `src/plugins/verifySignature.ts` | R1 | DONE |
| 8 | DEF-08 | Windows CRLF line ending edit failure in applyEditToContent | `src/tools/editCore.ts` | R1 | DONE |
| 9 | DEF-09 | Grep/Glob hardcoded `sh` and Unix `find` breaking on standard Windows | `src/tools/grepTool.ts`, `globTool.ts` | R1 | DONE |
| 10 | DEF-10 | Terminal UI UTF-16 code-unit surrogate corruption in input prompts & hooks | `src/ui/components/InputPrompt.tsx`, `hooks/useTextInput.ts` | R1 | DONE |
| 11 | DEF-11 | Process tree leaks on abort/timeout & MCP Stdio transport .pid property access defect | `src/tools/bashTool.ts`, `powerShellTool.ts`, `src/services/mcp/transports.ts` | R2 | DONE |
| 12 | DEF-12 | Acceptance test suite (`m9-m10-acceptance.e2e.test.ts`) testing in-file mirror classes instead of real `src/` modules | `tests/e2e/m9-m10-acceptance.e2e.test.ts` | R2 / R4 | DONE |
| 13 | DEF-13 | CI workflow and package.json omitting `tests/adversarial/` and `tests/e2e/` suites | `package.json`, `.github/workflows/ci.yml` | R2 / R4 | DONE |
| 14 | DEF-14 | Shell AST `isDangerousSedScript` ignoring standalone mutating sed commands (`w`, `W`, `r`, `R`, `a\`, `i\`, `c\`) | `src/tools/bashParser.ts` | R2 | DONE |
| 15 | DEF-15 | Shell AST tokenizer failing to validate parameter expansions (`${VAR:=...}`) | `src/tools/bashParser.ts` | R2 | DONE |
| 16 | DEF-16 | Windows PowerShell tool executing unconfined without AST gating, sandbox wrapping, or read-only classification | `src/tools/powerShellTool.ts` | R2 | DONE |
| 17 | DEF-17 | Sandbox drivers leaking host environment variables and sensitive API keys | `src/sandbox/drivers/linuxBwrap.ts`, `macosSeatbelt.ts`, `windowsToken.ts` | R2 | DONE |
| 18 | DEF-18 | Bubblewrap `--tmpfs` on regular file paths causing container startup crash | `src/sandbox/drivers/linuxBwrap.ts` | R2 | DONE |
| 19 | DEF-19 | `containsExcludedCommand` disjunctively matching any subcommand, allowing compound sandbox escapes | `src/sandbox/shouldUseSandbox.ts` | R2 | DONE |
| 20 | DEF-20 | `validateRbacPath` allowing sibling directory traversal due to missing trailing delimiter | `src/permissions/rbac.ts` | R2 | DONE |
| 21 | DEF-21 | `validateRbacCommand` evaluating only first token, allowing compound command bypass | `src/permissions/rbac.ts` | R3 | DONE |
| 22 | DEF-22 | PreToolUse hook override unconditionally granting allow behavior over hard denials | `src/core/agenticLoop/toolExecution.ts` | R3 | DONE |
| 23 | DEF-23 | `expandHome` using undefined `process.env.HOME` on Windows | `src/tools/pathUtils.ts`, `src/ui/components/MemoryPicker.tsx` | R3 | DONE |
| 24 | DEF-24 | `killProcessTree` POSIX PGID negative pid call throwing ESRCH for non-detached processes | `src/utils/processTree.ts` | R3 | DONE |
| 25 | DEF-25 | Missing uncaughtException / unhandledRejection handlers leaving TTY locked in raw mode | `src/entrypoint/cli.ts`, `src/ui/App.tsx`, `src/utils/terminal.ts` | R3 | DONE |
| 26 | DEF-26 | Unhandled `EPIPE` error on child process stdin stream crash | `src/hooks/executor.ts`, `src/ui/hooks/useStatusLine.ts` | R3 | DONE |
| 27 | DEF-27 | Unbounded telemetry tracer `_recordedSpans` memory leak | `src/services/telemetry/tracer.ts` | R3 | DONE |
| 28 | DEF-28 | `completeAsyncAgent` overwriting `"killed"` status in asyncAgentStore | `src/state/asyncAgentStore.ts` | R3 | DONE |
| 29 | DEF-29 | Windows `proper-lockfile` atomic rename collision on locked taskPath | `src/state/taskStore.ts` | R3 | DONE |
| 30 | DEF-30 | Task DAG cycle deadlock in `blockTask` due to missing cycle detection | `src/state/taskStore.ts` | R3 | DONE |
| 31 | DEF-31 | Unbounded subagent spawning without concurrency pool limits | `src/tools/agent/asyncLauncher.ts` | R4 | DONE |
| 32 | DEF-32 | Direct XML interpolation in `<system-reminder>` vulnerable to prompt injection | `src/agents/teamPromptInjection.ts` | R4 | DONE |
| 33 | DEF-33 | MCP tool call missing timeout and ignoring context abortSignal | `src/services/mcp/fetchTools.ts` | R4 | DONE |
| 34 | DEF-34 | macOS SBPL profile emitting `(allow file-read*)`, leaking sensitive user files | `src/sandbox/macosProfile.ts` | R4 | DONE |
| 35 | DEF-35 | WebFetch preapproved domain overbreadth for `huggingface.co` without path scoping | `src/tools/webFetch/preapproved.ts` | R4 | DONE |
| 36 | DEF-36 | WebFetch unconditionally rewriting `http:` to `https:`, breaking plain HTTP endpoints | `src/tools/webFetch/fetcher.ts` | R4 | DONE |
| 37 | DEF-37 | `appendTranscriptEntry` overwriting `latestPath` for all subagent sessions | `src/session/storage.ts` | R4 | DONE |
| 38 | DEF-38 | Phantom dependency `wrap-ansi` missing in `package.json` | `package.json`, `src/ui/utils/transcriptLines.ts` | R4 | DONE |
| 39 | DEF-39 | Hardcoded 80-column formatting corrupting layout on narrow terminals | `src/ui/components/TeammateViewer.tsx` | R4 | DONE |
| 40 | DEF-40 | MCP reconnect event listener accumulation without cleanup | `src/services/mcp/client.ts` | R4 | DONE |
| 41 | DEF-41 | Non-deterministic timing flakiness in `mcp.test.ts` | `tests/integration/mcp.test.ts` | R4 | DONE |

---

## Milestones

| # | Milestone Name | Scope | Dependencies | Status |
|---|----------------|-------|--------------|--------|
| M0 | Survey & Planning | 3-Explorer survey, defect mapping, PROJECT.md & TEST_INFRA.md | None | DONE |
| M1 | Domain R1: Core Architecture & Concurrent State | DEF-01 to DEF-10 | M0 | DONE |
| M2 | Domain R2: Security Defense & Sandbox Isolation | DEF-11 to DEF-20 | M1 | DONE |
| M3 | Domain R3: Cross-Platform Compatibility & Robustness | DEF-21 to DEF-30 | M2 | DONE |
| M4 | Domain R4: Test Suite Refactoring & CI/CD Workflow | DEF-31 to DEF-41, DEF-12/13 SUT fidelity | M3 | DONE |
| M5 | Dual Track: E2E Test Suite Creation (Tiers 1-4) | Comprehensive opaque-box test suite for all 41 defects | M0 | IN_PROGRESS |
| M6 | Final Verification: 100% Pass & Adversarial Hardening (Tier 5) | Full unit, integration, E2E, adversarial test run + Forensic Audit | M1, M2, M3, M4, M5 | PLANNED |

---

## Code Layout
```
easy-agent/
├── src/
│   ├── core/agenticLoop/        # Tool execution, hook pipeline, agent loop
│   ├── entrypoint/              # CLI, headless daemon, lifecycle
│   ├── hooks/                   # Hook executor, EPIPE handling
│   ├── permissions/             # Permissions, RBAC policies & validators
│   ├── plugins/                 # Plugin signatures & verification
│   ├── sandbox/                 # Sandbox drivers (linuxBwrap, macosSeatbelt, windowsToken)
│   ├── services/
│   │   ├── mcp/                 # MCP client, reconnect, transports, fetchTools
│   │   ├── skills/              # Skill DAG, preconditions, discovery
│   │   └── telemetry/           # Bounded telemetry tracer
│   ├── session/                 # Storage, transcript entry, session IDs
│   ├── state/                   # TaskStore (DAG, locking), AsyncAgentStore
│   ├── tools/                   # bashTool, powerShellTool, editCore, grepTool, globTool, webFetch
│   ├── ui/                      # Ink/React components, hooks, text input
│   └── utils/                   # processTree, pathUtils, logger
├── tests/
│   ├── unit/                    # Unit tests per subsystem
│   ├── integration/             # MCP, sandbox, and multi-tool integration tests
│   ├── adversarial/             # Security, concurrency, injection, and stress tests
│   └── e2e/                     # End-to-end acceptance tests (real SUT)
```
