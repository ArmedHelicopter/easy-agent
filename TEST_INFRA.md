# E2E Test Infra: easy-agent 41-Defect Verification

## Test Philosophy
- Opaque-box, requirement-driven. Derives test assertions from defects DEF-01 to DEF-41 and expected product behavior.
- Real System Under Test (SUT) fidelity: All tests MUST import real `src/` modules. Zero mirror/mock duplicate classes in test files.
- Multi-tier testing methodology:
  - **Tier 1 (Feature Coverage)**: Happy-path validation for all 41 defect fixes and core features.
  - **Tier 2 (Boundary & Corner Cases)**: Edge cases, Unicode surrogates, CRLF on Windows, IPv6 edge addresses, complex paths.
  - **Tier 3 (Cross-Feature Combinations)**: RBAC + PreToolUse hooks + Sandbox chaining + MCP Reconnect concurrency.
  - **Tier 4 (Real-World Application Scenarios)**: Multi-agent headless daemon runs, complex skill DAG execution, full CLI sessions.
  - **Tier 5 (Adversarial Coverage Hardening)**: Security exploit payloads, sandbox escapes, prompt injections, race conditions.

## Feature Inventory Coverage Matrix

| Feature / Defect | Tier 1 (Feature) | Tier 2 (Boundary) | Tier 3 (Cross-Feature) | Tier 4 (Scenario) | Tier 5 (Adversarial) |
|------------------|:----------------:|:-----------------:|:---------------------:|:-----------------:|:--------------------:|
| DEF-01 to DEF-10 (R1 Core & Concurrency) | 5 per defect | 5 per defect | ✓ | ✓ | ✓ |
| DEF-11 to DEF-20 (R2 Security & Sandbox) | 5 per defect | 5 per defect | ✓ | ✓ | ✓ |
| DEF-21 to DEF-30 (R3 Cross-Platform)    | 5 per defect | 5 per defect | ✓ | ✓ | ✓ |
| DEF-31 to DEF-41 (R4 Test Suite & CI)   | 5 per defect | 5 per defect | ✓ | ✓ | ✓ |

## Test Invocation Commands
- **Unit Suite**: `npx tsx --test "tests/unit/**/*.test.ts"`
- **Integration Suite**: `npx tsx --test --test-concurrency=1 "tests/integration/*.test.ts"`
- **Adversarial Suite**: `npx tsx --test tests/adversarial/security-concurrency-stress.test.ts tests/adversarial/empirical-challenger-verification.test.ts`
- **E2E Acceptance Suite**: `npx tsx --test tests/e2e/m9-m10-acceptance.e2e.test.ts`
- **All Tests Combined**: `npm run test:all`
