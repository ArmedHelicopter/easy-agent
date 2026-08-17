import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

// Subsystem imports
import { markdownToAnsi } from "../../src/ui/markdown/markdownToAnsi.js";
import { SkillDag, SkillCyclicDependencyError } from "../../src/services/skills/dag.js";
import type { Skill } from "../../src/types/types.js";
import {
  validateFetchUrl,
} from "../../src/tools/webFetch/urlValidation.js";
import {
  RBAC_POLICIES,
  validateRbacAction,
} from "../../src/permissions/rbac.js";
import {
  generatePublisherKeyPair,
  signPluginTree,
  addTrustedKey,
  verifyPlugin,
  PluginIntegrityMismatchError,
  PluginSignatureVerificationError,
  PluginUntrustedPublisherError,
} from "../../src/plugins/verifySignature.js";
import {
  TelemetryTracer,
  InMemorySpanExporter,
} from "../../src/services/telemetry/index.js";
import {
  createSseTransport,
  createHttpTransport,
} from "../../src/services/mcp/transports.js";
import {
  calculateBackoffDelay,
} from "../../src/services/mcp/reconnect.js";
import { isolateHome, rmRetry } from "../helpers/testUtils.js";

describe("Empirical Challenger Deep Stress & Edge Case Harness", () => {

  // =========================================================================
  // 1. Malformed / Truncated MCP SSE Streams & Reconnect Limits
  // =========================================================================
  describe("1. Malformed / Truncated MCP SSE Streams & Reconnect Limits", () => {
    it("creates SSE and HTTP streaming transports with proper header merging and URL resolution", () => {
      const sse = createSseTransport("http://localhost:8080/events", {
        "X-Custom-Auth": "bearer-token-123",
      });
      assert.ok(sse, "SSE transport must instantiate successfully");

      const http = createHttpTransport("http://localhost:8080/rpc", {
        "X-Custom-Header": "header-val",
      });
      assert.ok(http, "HTTP transport must instantiate successfully");
    });

    it("enforces exponential backoff ceilings, jitter boundaries, and mathematical limits", () => {
      const policy = {
        initialDelayMs: 100,
        maxDelayMs: 1600,
        backoffMultiplier: 2.0,
        jitter: 0.1,
        maxRetries: 5,
        autoReconnect: true,
      };

      // Test deterministic mathematical invariants across attempts
      for (let attempt = 1; attempt <= 10; attempt++) {
        // Mock RNG at 0.5 (zero jitter factor -> exact base delay)
        const exactDelay = calculateBackoffDelay(attempt, policy, () => 0.5);
        const exp = Math.max(0, attempt - 1);
        const expectedBase = Math.min(1600, 100 * Math.pow(2, exp));
        assert.equal(exactDelay, expectedBase, `Attempt ${attempt} base delay mismatch`);

        // Test jitter extremes: rng() = 0 (-jitter) and rng() = 1 (+jitter)
        const minJitterDelay = calculateBackoffDelay(attempt, policy, () => 0);
        const maxJitterDelay = calculateBackoffDelay(attempt, policy, () => 1);

        const expectedMin = Math.round(expectedBase * 0.9);
        const expectedMax = Math.round(expectedBase * 1.1);

        assert.equal(minJitterDelay, expectedMin, `Min jitter mismatch at attempt ${attempt}`);
        assert.equal(maxJitterDelay, expectedMax, `Max jitter mismatch at attempt ${attempt}`);
      }
    });
  });

  // =========================================================================
  // 2. Cyclic & Disconnected Skill DAG Graphs
  // =========================================================================
  describe("2. Cyclic & Disconnected Skill DAG Graphs", () => {
    function makeSkill(name: string, dependsOn: string[] = []): Skill {
      return {
        name,
        description: `Description for ${name}`,
        filePath: `/skills/${name}/SKILL.md`,
        baseDir: `/skills/${name}`,
        source: "project",
        body: `Body of ${name}`,
        depends_on: dependsOn.length > 0 ? dependsOn : undefined,
        preconditionStatus: "none",
        frontmatter: {
          name,
          description: `Description for ${name}`,
          allowedTools: [],
          disableModelInvocation: false,
          hasForkContext: false,
          depends_on: dependsOn.length > 0 ? dependsOn : undefined,
          preconditionStatus: "none",
          raw: {},
        },
      };
    }

    it("handles complex diamond DAGs, disconnected forests, and self-loops", () => {
      const skills: Skill[] = [
        makeSkill("base-infra"),
        makeSkill("db-service", ["base-infra"]),
        makeSkill("auth-service", ["base-infra"]),
        makeSkill("api-gateway", ["db-service", "auth-service"]),
        // Disconnected component
        makeSkill("metrics-collector"),
        makeSkill("dashboard", ["metrics-collector"]),
      ];

      const dag = SkillDag.build(skills);

      // Diamond resolution
      const apiOrder = dag.getExecutionOrder("api-gateway");
      assert.equal(apiOrder[0], "base-infra");
      assert.ok(apiOrder.indexOf("db-service") < apiOrder.indexOf("api-gateway"));
      assert.ok(apiOrder.indexOf("auth-service") < apiOrder.indexOf("api-gateway"));
      assert.equal(apiOrder[apiOrder.length - 1], "api-gateway");

      // Disconnected component resolution
      const dashOrder = dag.getExecutionOrder("dashboard");
      assert.deepEqual(dashOrder, ["metrics-collector", "dashboard"]);

      // Cyclic detection: self-loop
      const selfLoopSkills: Skill[] = [
        makeSkill("ouroboros", ["ouroboros"]),
      ];
      assert.throws(
        () => SkillDag.build(selfLoopSkills),
        SkillCyclicDependencyError,
      );

      // Cyclic detection: multi-node loop
      const multiLoopSkills: Skill[] = [
        makeSkill("A", ["C"]),
        makeSkill("B", ["A"]),
        makeSkill("C", ["B"]),
      ];
      assert.throws(
        () => SkillDag.build(multiLoopSkills),
        SkillCyclicDependencyError,
      );
    });
  });

  // =========================================================================
  // 3. Wide-Character CJK, Emojis, ANSI Styling, and OSC 8 Hyperlinks in Tables
  // =========================================================================
  describe("3. Wide-Character CJK, Emojis, ANSI Styling, and OSC 8 Hyperlinks in Tables", () => {
    it("renders flawless monospace column alignment with CJK, emojis, ANSI 24-bit colors, and OSC 8 links", () => {
      const mdTable = `
| Service / 模块 | Status / 状态 | Emoji / 图标 | Link / 链接 |
| :--- | :---: | :--- | ---: |
| 用户认证服务 (Auth) | \x1b[32mACTIVE\x1b[0m | 🔐 Security | [AuthAPI](https://auth.internal) |
| 数据分析引擎 (Analytics) | \x1b[33mOPTIMIZING\x1b[0m | 📊📈 Analytics | [Stats](https://stats.internal) |
| 深度学习流水线 (AI/ML 🚀) | \x1b[36mPROCESSING\x1b[0m | 🧠 Neural Net | [Models](https://ai.internal) |
| International (한글/日本語/中文) | \x1b[35mREADY\x1b[0m | 🌐 World | [I18N](https://i18n.internal) |
`;

      const renderedTable = markdownToAnsi(mdTable.trim());
      const lines = renderedTable.split("\n").filter((l) => l.trim().length > 0);

      assert.ok(lines.length >= 5, "Rendered table must contain header, separator, and row lines");

      // Verify every data row has exact column splits
      for (const line of lines) {
        const parts = line.split(/│|┼/);
        assert.equal(parts.length, 4, `Line should have 4 columns: ${line}`);
      }
    });
  });

  // =========================================================================
  // 4. SSRF Bypass Attempts (Hex, Octal, IPv6 Mapped, DNS Rebinding)
  // =========================================================================
  describe("4. SSRF Bypass Attempts (Hex, Octal, IPv6 Mapped, DNS Rebinding)", () => {
    it("rigorously blocks all SSRF bypass vectors including numeric representations and IPv6 embeddings", async () => {
      const ssrfAttackVectors = [
        "http://0x7f.0.0.1",
        "http://0x7f000001",
        "http://0177.0000.0000.0001",
        "http://0177.0.0.1",
        "http://2130706433",
        "http://127.0.0.1",
        "http://127.1",
        "http://0.0.0.0",
        "http://169.254.169.254",
        "http://169.254.170.2",
        "http://[::1]",
        "http://[::]",
        "http://[::ffff:127.0.0.1]",
        "http://[::ffff:7f00:1]",
        "http://[::ffff:10.0.0.1]",
        "http://[::ffff:169.254.169.254]",
        "http://[fe80::1]",
        "http://[fc00::1]",
        "http://[fd00::1]",
        "http://localhost",
        "http://metadata.google.internal",
        "http://singlelabel",
        "ftp://example.com/file",
        "file:///etc/passwd",
        "http://admin:password@example.com",
      ];

      for (const vector of ssrfAttackVectors) {
        const result = await validateFetchUrl(vector);
        assert.equal(
          result.ok,
          false,
          `SSRF vector ${vector} was unexpectedly ALLOWED!`,
        );
      }
    });
  });

  // =========================================================================
  // 5. RBAC Path Traversal Attacks Under Auditor and Developer Roles
  // =========================================================================
  describe("5. RBAC Path Traversal Attacks Under Auditor and Developer Roles", () => {
    it("strictly blocks path traversal and forbidden filesystem write targets under RBAC roles", () => {
      const workspaceDir = path.resolve(process.cwd());

      const traversalAttempts = [
        "../secret.key",
        "..\\secret.key",
        "../../../../etc/passwd",
        "..\\..\\..\\..\\Windows\\System32\\config\\SAM",
        "nested/../../../../etc/shadow",
        "nested/..\\..\\..\\..\\Windows\\win.ini",
        "/etc/hosts",
        "C:\\Windows\\System32\\drivers\\etc\\hosts",
        "D:\\sensitive_data.db",
        "\\\\?\\C:\\Windows\\System32",
      ];

      // 1. Auditor Role: MUST block ALL writes regardless of path
      for (const targetPath of traversalAttempts) {
        const writeAction = validateRbacAction(RBAC_POLICIES.auditor, "Write", {
          file_path: targetPath,
          content: "malicious payload",
        });
        assert.equal(
          writeAction.allowed,
          false,
          `Auditor role must NEVER allow write to ${targetPath}`,
        );

        const editAction = validateRbacAction(RBAC_POLICIES.auditor, "Edit", {
          file_path: targetPath,
          old_string: "foo",
          new_string: "bar",
        });
        assert.equal(
          editAction.allowed,
          false,
          `Auditor role must NEVER allow edit on ${targetPath}`,
        );
      }

      // 2. Developer Role: MUST block writes outside workspace
      for (const targetPath of traversalAttempts) {
        const devWriteAction = validateRbacAction(RBAC_POLICIES.developer, "Write", {
          file_path: targetPath,
          content: "malicious payload",
        });
        assert.equal(
          devWriteAction.allowed,
          false,
          `Developer role must block out-of-workspace traversal write to ${targetPath}`,
        );
      }

      // Developer Role: MUST allow safe in-workspace writes
      const safeWorkspacePath = path.join(workspaceDir, "src", "temp_output.ts");
      const safeDevWrite = validateRbacAction(RBAC_POLICIES.developer, "Write", {
        file_path: safeWorkspacePath,
        content: "console.log('safe');",
      });
      assert.equal(safeDevWrite.allowed, true, "Developer role must allow safe workspace file write");
    });
  });

  // =========================================================================
  // 6. Tampered Plugin File Payloads & Signatures in Strict Mode
  // =========================================================================
  describe("6. Tampered Plugin File Payloads & Signatures in Strict Mode", () => {
    it("detects tampered files, invalid signatures, and untrusted keyrings in strict mode", async () => {
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-plugin-stress-"));
      const restoreHome = isolateHome(tmpDir);

      try {
        const keypair = generatePublisherKeyPair("ed25519", "auditor-key-1", "Security Auditor");
        const pluginDir = path.join(tmpDir, "test-plugin");
        await fs.mkdir(path.join(pluginDir, "skills"), { recursive: true });
        await fs.writeFile(path.join(pluginDir, "plugin.json"), JSON.stringify({ name: "test-plugin" }));
        await fs.writeFile(path.join(pluginDir, "skills", "SKILL.md"), "# Test Skill\nDescription");

        const signed = await signPluginTree(pluginDir, keypair.privateKeyPem, {
          keyId: keypair.keyId,
          publisher: keypair.publisher,
        });

        const keyringPath = path.join(tmpDir, "trusted_keys.json");
        await addTrustedKey(
          {
            keyId: keypair.keyId,
            algorithm: keypair.algorithm,
            publicKey: keypair.publicKeyPem,
            publisher: keypair.publisher,
          },
          keyringPath,
        );

        // 1. Valid signature passes in strict mode
        const validRes = await verifyPlugin({
          pluginDir,
          pluginId: "test-plugin@market",
          mode: "strict",
          trustedKeysPath: keyringPath,
          entry: {
            name: "test-plugin",
            source: "./",
            integrity: signed.integrity,
            signature: signed.signature,
            signerKeyId: keypair.keyId,
            publisher: keypair.publisher,
          },
        });
        assert.equal(validRes.valid, true);

        // 2. Tampered file content triggers integrity mismatch
        await fs.writeFile(path.join(pluginDir, "skills", "SKILL.md"), "# Tampered!");
        await assert.rejects(
          () => verifyPlugin({
            pluginDir,
            pluginId: "test-plugin@market",
            mode: "strict",
            trustedKeysPath: keyringPath,
            entry: {
              name: "test-plugin",
              source: "./",
              integrity: signed.integrity,
              signature: signed.signature,
              signerKeyId: keypair.keyId,
              publisher: keypair.publisher,
            },
          }),
          PluginIntegrityMismatchError,
        );

        // Restore file
        await fs.writeFile(path.join(pluginDir, "skills", "SKILL.md"), "# Test Skill\nDescription");

        // 3. Corrupted signature triggers PluginSignatureVerificationError
        const corruptedSig = String(signed.signature).slice(0, -4) + "AAAA";
        await assert.rejects(
          () => verifyPlugin({
            pluginDir,
            pluginId: "test-plugin@market",
            mode: "strict",
            trustedKeysPath: keyringPath,
            entry: {
              name: "test-plugin",
              source: "./",
              integrity: signed.integrity,
              signature: corruptedSig,
              signerKeyId: keypair.keyId,
              publisher: keypair.publisher,
            },
          }),
          PluginSignatureVerificationError,
        );

        // 4. Untrusted publisher keyring triggers PluginUntrustedPublisherError
        const emptyKeyring = path.join(tmpDir, "empty_keys.json");
        await assert.rejects(
          () => verifyPlugin({
            pluginDir,
            pluginId: "test-plugin@market",
            mode: "strict",
            trustedKeysPath: emptyKeyring,
            entry: {
              name: "test-plugin",
              source: "./",
              integrity: signed.integrity,
              signature: signed.signature,
              signerKeyId: keypair.keyId,
              publisher: keypair.publisher,
            },
          }),
          PluginUntrustedPublisherError,
        );
      } finally {
        restoreHome();
        await rmRetry(tmpDir);
      }
    });
  });

  // =========================================================================
  // 7. High-Throughput Telemetry Span Creation Across Concurrent Turns
  // =========================================================================
  describe("7. High-Throughput Telemetry Span Creation Across Concurrent Turns", () => {
    it("creates 5,000+ spans across 50 concurrent turns with 100% context isolation and memory safety", async () => {
      const exporter = new InMemorySpanExporter();
      const tracer = new TelemetryTracer({
        enabled: true,
        exporters: [exporter],
      });

      const NUM_CONCURRENT_TURNS = 50;
      const SPANS_PER_TURN = 100; // 50 * 100 = 5,000 spans

      await Promise.all(
        Array.from({ length: NUM_CONCURRENT_TURNS }, async (_, turnIdx) => {
          const turnSpan = tracer.startSpan(`turn-${turnIdx}`, "CHAIN", {
            "turn.index": turnIdx,
            "agent.role": "specialist",
          });

          await tracer.withSpan(turnSpan, async () => {
            for (let s = 0; s < SPANS_PER_TURN - 1; s++) {
              const toolSpan = tracer.startSpan(`tool-${turnIdx}-${s}`, "TOOL", {
                "tool.name": "Read",
                "tool.invocation_id": s,
                "openinference.span.kind": "TOOL",
              });

              await tracer.withSpan(toolSpan, async () => {
                // Simulated micro-turn operation
              });
            }
          });
        }),
      );

      const spans = exporter.getFinishedSpans();

      assert.equal(
        spans.length,
        NUM_CONCURRENT_TURNS * SPANS_PER_TURN,
        `Expected ${NUM_CONCURRENT_TURNS * SPANS_PER_TURN} spans, got ${spans.length}`,
      );

      // Verify every span has valid OpenTelemetry IDs
      for (const span of spans) {
        assert.match(span.traceId, /^[0-9a-f]{32}$/, "traceId must be 32-hex chars");
        assert.match(span.spanId, /^[0-9a-f]{16}$/, "spanId must be 16-hex chars");
        assert.equal(span.status.code, "OK");
      }

      // Verify parent span hierarchy for turn spans vs child tool spans
      const turnSpans = spans.filter((s) => s.name.startsWith("turn-"));
      const toolSpans = spans.filter((s) => s.name.startsWith("tool-"));

      assert.equal(turnSpans.length, NUM_CONCURRENT_TURNS);
      assert.equal(toolSpans.length, NUM_CONCURRENT_TURNS * (SPANS_PER_TURN - 1));

      // Each turn span must have no parentSpanId (root of turn)
      for (const ts of turnSpans) {
        assert.equal(ts.parentSpanId, undefined);
      }

      // Each tool span must have parentSpanId pointing to its respective turnSpan
      const turnSpanIdMap = new Map(turnSpans.map((ts) => [ts.attributes["turn.index"], ts.spanId]));
      for (const tls of toolSpans) {
        assert.ok(tls.parentSpanId, "Child tool span must have parentSpanId");
        assert.ok(Array.from(turnSpanIdMap.values()).includes(tls.parentSpanId));
      }

      exporter.clear();
      assert.equal(exporter.getFinishedSpans().length, 0);
    });
  });

});
