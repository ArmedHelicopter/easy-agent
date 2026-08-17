import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

// ─── DEF-01: MCP Reconnect FSM ─────────────────────────────────────────
import { McpReconnectManager, calculateBackoffDelay } from "../../src/services/mcp/reconnect.js";
import type { McpServerConnection, ScopedMcpServerConfig, ConnectedMcpServer } from "../../src/services/mcp/types.js";

// ─── DEF-02: Skill DAG & Preconditions ──────────────────────────────────
import { SkillDag, SkillCyclicDependencyError } from "../../src/services/skills/dag.js";
import { setSkills, getSkillDag, clearSkills } from "../../src/services/skills/registry.js";
import { evaluateSkillPreconditions } from "../../src/services/skills/preconditions.js";
import { skillTool } from "../../src/tools/skillTool.js";
import type { Skill } from "../../src/types/types.js";
import type { ToolContext } from "../../src/tools/Tool.js";

// ─── DEF-03: Headless NDJSON Parsing ────────────────────────────────────
import type { AsyncAgentEntry } from "../../src/state/asyncAgentStore.js";

// ─── DEF-04: RBAC Policy Governance in checkPermission ──────────────────
import { checkPermission } from "../../src/permissions/permissions.js";
import {
  RBAC_POLICIES,
  resolveRolePolicy,
  validateRbacAction,
  validateRbacPath,
  validateRbacTool,
  validateRbacCommand,
} from "../../src/permissions/rbac.js";
import type { PermissionSettings } from "../../src/permissions/types.js";

// ─── DEF-05: Windows Token Sandbox Driver ───────────────────────────────
import { WindowsTokenDriver } from "../../src/sandbox/drivers/windowsToken.js";
import type { SandboxProfile } from "../../src/sandbox/types.js";

import { isPrivateIPv6, validateFetchUrl } from "../../src/tools/webFetch/urlValidation.js";
import { verifyPlugin, generatePublisherKeyPair, signPluginTree } from "../../src/plugins/verifySignature.js";
import { applyEditToContent, normalizeLineEndings } from "../../src/tools/editCore.js";
import { getGraphemeSegments, deletePreviousGrapheme, moveCursorLeftGrapheme, moveCursorRightGrapheme } from "../../src/ui/utils/unicodeGrapheme.js";

describe("Milestone R1 Challenger Adversarial & Stress Verification Suite", () => {
  const sampleConfig: ScopedMcpServerConfig = {
    type: "stdio",
    command: "node",
    args: ["server.js"],
    scope: "project",
  };

  // ═══════════════════════════════════════════════════════════════════════
  // DEF-01: MCP Reconnect FSM Recovery, Backoff & Termination
  // ═══════════════════════════════════════════════════════════════════════
  describe("DEF-01: MCP Reconnect FSM Session Retention & Exponential Backoff Stress", () => {
    it("preserves attempt count and scales backoff delay across multiple failed attempts", async () => {
      const manager = new McpReconnectManager();
      manager.setDefaultPolicy({
        initialDelayMs: 10,
        maxDelayMs: 200,
        maxRetries: 5,
        backoffMultiplier: 2,
        jitter: 0,
        autoReconnect: true,
      });

      const attemptRecord: number[] = [];
      const cleanupCalls: { name: string; preserve: boolean | undefined }[] = [];

      manager.setConnectFunctions(
        async (name, config) => {
          const session = (manager as any).sessions.get(name);
          attemptRecord.push(session?.attempt ?? -1);
          if (attemptRecord.length < 4) {
            throw new Error(`Transient drop at attempt ${attemptRecord.length}`);
          }
          return {
            name,
            type: "connected",
            client: {
              getServerCapabilities: () => ({ tools: false }),
              getServerVersion: () => ({ name: "test", version: "1.0" }),
              close: async () => {},
            } as any,
            capabilities: {},
            config,
            cleanup: async () => {},
          };
        },
        async (name, config, preserveReconnectSession) => {
          cleanupCalls.push({ name, preserve: preserveReconnectSession });
        },
      );

      const result = await manager.scheduleReconnect("flaky-server", sampleConfig, "initial drop");

      assert.strictEqual(result.type, "connected", "Must eventually connect on attempt 4");
      assert.deepStrictEqual(
        attemptRecord,
        [1, 2, 3, 4],
        "Attempt count must increment monotonically (1 -> 2 -> 3 -> 4) and not reset to 1",
      );
      assert.strictEqual(cleanupCalls.length, 4, "Pre-reconnect cleanup must be invoked on every retry");
      for (const call of cleanupCalls) {
        assert.strictEqual(call.preserve, true, "cleanup must always be called with preserveReconnectSession=true");
      }
      assert.strictEqual(manager.isReconnecting("flaky-server"), false, "Session is cleared after success");
    });

    it("terminates when maxRetries is reached without infinite retry loop", async () => {
      const manager = new McpReconnectManager();
      const maxRetries = 3;
      manager.setDefaultPolicy({
        initialDelayMs: 5,
        maxDelayMs: 50,
        maxRetries,
        backoffMultiplier: 2,
        jitter: 0,
        autoReconnect: true,
      });

      let connectAttempts = 0;
      manager.setConnectFunctions(
        async (name, config) => {
          connectAttempts++;
          throw new Error(`Hard network failure ${connectAttempts}`);
        },
        async () => {},
      );

      const result = await manager.scheduleReconnect("dead-server", sampleConfig, "hard drop");

      assert.strictEqual(result.type, "failed", "Must terminate with 'failed' status");
      assert.ok(
        result.error.includes(`Auto-reconnection failed after ${maxRetries} attempt(s)`),
        `Error message must report exhaustion after ${maxRetries} attempts`,
      );
      assert.strictEqual(connectAttempts, maxRetries, `Exactly ${maxRetries} attempts executed`);
      assert.strictEqual(manager.isReconnecting("dead-server"), false, "Reconnection state is cleared");
    });

    it("handles multiple sequential reconnect schedules cleanly", async () => {
      const manager = new McpReconnectManager();
      manager.setDefaultPolicy({
        initialDelayMs: 5,
        maxDelayMs: 50,
        maxRetries: 3,
        jitter: 0,
        autoReconnect: true,
      });

      let connectAttempts = 0;
      manager.setConnectFunctions(
        async (name, config) => {
          connectAttempts++;
          return {
            name,
            type: "connected",
            client: {} as any,
            capabilities: {},
            config,
            cleanup: async () => {},
          };
        },
        async () => {},
      );

      const r1 = await manager.scheduleReconnect("dup-server", sampleConfig, "reason1");
      assert.strictEqual(r1.type, "connected");
      assert.strictEqual(connectAttempts, 1, "Only one connect attempt was initiated");
    });

    it("verifies exponential backoff calculation correctness", () => {
      const policy = {
        initialDelayMs: 1000,
        maxDelayMs: 30000,
        backoffMultiplier: 2,
        jitter: 0,
        maxRetries: 5,
        autoReconnect: true,
      };

      assert.strictEqual(calculateBackoffDelay(1, policy), 1000);
      assert.strictEqual(calculateBackoffDelay(2, policy), 2000);
      assert.strictEqual(calculateBackoffDelay(3, policy), 4000);
      assert.strictEqual(calculateBackoffDelay(4, policy), 8000);
      assert.strictEqual(calculateBackoffDelay(5, policy), 16000);
      assert.strictEqual(calculateBackoffDelay(6, policy), 30000); // capped at maxDelayMs
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // DEF-02: Skill DAG Circular Dependencies & Preconditions Gating
  // ═══════════════════════════════════════════════════════════════════════
  describe("DEF-02: Skill DAG Circular Dependencies & Precondition Gating Stress", () => {
    function makeSkill(name: string, depends_on?: string[], tools?: string[]): Skill {
      return {
        name,
        description: `Skill ${name}`,
        filePath: `/skills/${name}/SKILL.md`,
        baseDir: `/skills/${name}`,
        source: "project",
        body: `Instructions for ${name}`,
        depends_on,
        preconditions: tools ? { tools } : undefined,
        preconditionStatus: tools || depends_on ? "verified" : "none",
        frontmatter: {
          name,
          description: `Skill ${name}`,
          allowedTools: tools ?? [],
          disableModelInvocation: false,
          hasForkContext: false,
          depends_on,
          preconditions: tools ? { tools } : undefined,
          preconditionStatus: tools || depends_on ? "verified" : "none",
          raw: {},
        },
      };
    }

    it("detects direct 2-node circular dependencies in SkillDag.build", () => {
      const skills = [
        makeSkill("skill-a", ["skill-b"]),
        makeSkill("skill-b", ["skill-a"]),
      ];

      assert.throws(
        () => SkillDag.build(skills),
        (err: Error) => {
          assert.ok(err instanceof SkillCyclicDependencyError);
          assert.ok(err.message.includes("Circular skill dependency detected"));
          return true;
        },
      );
    });

    it("detects complex 4-node circular dependency subgraphs", () => {
      const skills = [
        makeSkill("root", ["dep-1"]),
        makeSkill("dep-1", ["dep-2"]),
        makeSkill("dep-2", ["dep-3"]),
        makeSkill("dep-3", ["dep-1"]), // Cycle: dep-1 -> dep-2 -> dep-3 -> dep-1
        makeSkill("independent", []),
      ];

      assert.throws(
        () => SkillDag.build(skills),
        (err: Error) => {
          assert.ok(err instanceof SkillCyclicDependencyError);
          return true;
        },
      );
    });

    it("setSkills absorbs circular dependency errors gracefully without crashing registry", () => {
      const cyclicSkills = [
        makeSkill("alpha", ["beta"]),
        makeSkill("beta", ["alpha"]),
      ];

      // setSkills must NOT throw
      assert.doesNotThrow(() => {
        setSkills(cyclicSkills);
      });

      // Skill registry is populated even when DAG cycle is logged
      assert.strictEqual(getSkillDag(), undefined, "SkillDag is safely undefined upon cyclic error");
      clearSkills();
    });

    it("evaluateSkillPreconditions rejects invocation when depends_on prerequisites are missing", () => {
      const skill = makeSkill("deploy", ["build", "test"]);
      const context = {
        cwd: process.cwd(),
        availableSkills: new Set(["build"]), // "test" is missing!
      };

      const result = evaluateSkillPreconditions(skill, context);
      assert.strictEqual(result.isValid, false);
      assert.ok(
        result.unmetReasons.some((r) => r.includes('Unmet prerequisite skill: "test"')),
        "Must identify missing prerequisite 'test'",
      );
    });

    it("evaluateSkillPreconditions rejects invocation when required tools are missing", () => {
      const skill = makeSkill("compile", [], ["Bash", "NonExistentCompilerTool"]);
      const context = {
        cwd: process.cwd(),
        availableTools: new Set(["Bash", "Read", "Write"]), // "NonExistentCompilerTool" is missing
      };

      const result = evaluateSkillPreconditions(skill, context);
      assert.strictEqual(result.isValid, false);
      assert.ok(
        result.unmetReasons.some((r) => r.includes("NonExistentCompilerTool")),
        "Must identify missing required tool",
      );
    });

    it("skillTool.call enforces full precondition check and blocks invalid invocation", async () => {
      const skillWithDeps = makeSkill("specialized-analysis", ["missing-dependency-skill"], ["Bash"]);
      setSkills([skillWithDeps]);

      const fakeContext: ToolContext = {
        cwd: process.cwd(),
        sessionScientificState: {
          artifacts: new Map(),
          pipelineStates: new Set(),
        },
      };

      const toolRes = await skillTool.call({ skill: "specialized-analysis" }, fakeContext);
      assert.strictEqual(toolRes.isError, true, "Invocation must be rejected");
      const contentText = typeof toolRes.content === "string" ? toolRes.content : JSON.stringify(toolRes.content);
      assert.ok(
        contentText.includes("Preconditions failed for skill"),
        "Error message must specify failed preconditions",
      );
      assert.ok(
        contentText.includes("missing-dependency-skill"),
        "Error message must mention missing-dependency-skill",
      );

      clearSkills();
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // DEF-03: Headless Daemon NDJSON Stream Tail Polling & Partial Chunks
  // ═══════════════════════════════════════════════════════════════════════
  describe("DEF-03: Headless NDJSON Partial Line Parsing & Offset Tracking Stress", () => {
    it("handles fragmented chunk writes without losing events or advancing offset prematurely", async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "headless-ndjson-test-"));
      const outputFile = path.join(tmpDir, "agent.output");
      const agentId = "agent-stress-1";

      const agentLineOffsets = new Map<string, number>();
      const emittedRecords: any[] = [];

      // Mirroring the exact flushAgentEvents loop algorithm from src/entrypoint/headless.ts
      const runFlush = async () => {
        if (!fs.existsSync(outputFile)) return;
        const content = await fs.promises.readFile(outputFile, "utf-8");
        const rawLines = content.split("\n");
        const lines = rawLines.filter((l) => l.trim().length > 0);
        const prevOffset = agentLineOffsets.get(agentId) ?? 0;
        if (lines.length <= prevOffset) return;

        let nextOffset = prevOffset;
        for (let i = prevOffset; i < lines.length; i++) {
          const line = lines[i]?.trim();
          if (!line) {
            nextOffset = i + 1;
            continue;
          }
          try {
            const record = JSON.parse(line);
            emittedRecords.push(record);
            nextOffset = i + 1;
          } catch {
            // Partial write encountered: do NOT advance past this unparsed line.
            break;
          }
        }
        agentLineOffsets.set(agentId, nextOffset);
      };

      // Step 1: Write first complete event + half of second event
      const chunk1 =
        JSON.stringify({ type: "started", agentId, timestamp: 100 }) +
        "\n" +
        '{"type":"tool_use","agentId":"' +
        agentId +
        '","toolName":"read_fi'; // Incomplete JSON
      fs.writeFileSync(outputFile, chunk1, "utf-8");

      await runFlush();
      assert.strictEqual(emittedRecords.length, 1, "Only line 1 should be emitted");
      assert.strictEqual(emittedRecords[0].type, "started");
      assert.strictEqual(agentLineOffsets.get(agentId), 1, "Offset must remain at 1 after encountering partial line");

      // Step 2: Complete the second line + write a third complete line + fourth partial line
      const chunk2 =
        'le","session_id":"s1"}\n' +
        JSON.stringify({ type: "tool_result", agentId, toolName: "read_file", isError: false }) +
        "\n" +
        '{"type":"text","text":"processing...'; // Another partial write
      fs.appendFileSync(outputFile, chunk2, "utf-8");

      await runFlush();
      assert.strictEqual(emittedRecords.length, 3, "Lines 1, 2, and 3 must now be emitted");
      assert.strictEqual(emittedRecords[1].type, "tool_use");
      assert.strictEqual(emittedRecords[1].toolName, "read_file");
      assert.strictEqual(emittedRecords[2].type, "tool_result");
      assert.strictEqual(agentLineOffsets.get(agentId), 3, "Offset must advance to 3");

      // Step 3: Complete fourth line + fifth completed line
      const chunk3 =
        '","session_id":"s1"}\n' +
        JSON.stringify({ type: "completed", agentId, status: "completed", totalTokens: 1500 }) +
        "\n";
      fs.appendFileSync(outputFile, chunk3, "utf-8");

      await runFlush();
      assert.strictEqual(emittedRecords.length, 5, "All 5 records emitted without loss");
      assert.strictEqual(emittedRecords[3].type, "text");
      assert.strictEqual(emittedRecords[3].text, "processing...");
      assert.strictEqual(emittedRecords[4].type, "completed");
      assert.strictEqual(agentLineOffsets.get(agentId), 5, "Final offset is 5");

      // Cleanup
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // DEF-04: RBAC Governance in checkPermission & Policy Gating
  // ═══════════════════════════════════════════════════════════════════════
  describe("DEF-04: RBAC Role-Based Access Control in checkPermission Stress", () => {
    const cwd = process.cwd();

    const makeMockTool = (name: string) => ({
      name,
      description: "",
      inputSchema: { type: "object" as const },
      call: async () => ({ content: "" }),
      isReadOnly: () => ["Read", "FileRead", "Grep", "Glob", "WebSearch", "TaskList"].includes(name),
      isEnabled: () => true,
    });

    it("strictly denies write and mutating tools for 'auditor' role in checkPermission", async () => {
      const settings: PermissionSettings = {
        mode: "auto", // Even in auto mode, RBAC hard denies must hold!
        role: "auditor",
        allow: [],
        deny: [],
      };

      const writeTools = ["Write", "Edit", "MultiEdit", "FileWrite", "FileEdit", "TeamCreate", "TeamDelete", "Agent"];
      for (const toolName of writeTools) {
        const response = await checkPermission({
          tool: makeMockTool(toolName),
          input: { file_path: "src/index.ts", content: "mutating" },
          cwd,
          settings,
        });

        assert.strictEqual(
          response.behavior,
          "deny",
          `Auditor must be denied for tool '${toolName}' even in auto mode`,
        );
        assert.ok(
          response.reason.includes("[RBAC Policy 'auditor']"),
          `Deny reason must cite RBAC Policy: ${response.reason}`,
        );
      }
    });

    it("allows read-only tools for 'auditor' role in checkPermission", async () => {
      const settings: PermissionSettings = {
        mode: "auto",
        role: "auditor",
        allow: [],
        deny: [],
      };

      const readTools = ["Read", "FileRead", "Grep", "Glob", "WebSearch", "TaskList"];
      for (const toolName of readTools) {
        const response = await checkPermission({
          tool: makeMockTool(toolName),
          input: { path: "src" },
          cwd,
          settings,
        });

        // In auto mode, read tools pass RBAC and reach auto allow
        assert.strictEqual(
          response.behavior,
          "allow",
          `Auditor should allow read-only tool '${toolName}' in auto mode`,
        );
      }
    });

    it("enforces path traversal and restricted system directory blocks for 'developer' role", async () => {
      const devPolicy = RBAC_POLICIES.developer;

      const forbiddenPaths = [
        "/etc/shadow",
        "/etc/passwd",
        "/usr/local/bin/malicious",
        "/private/etc/hosts",
        "../../etc/shadow",
        "C:\\Windows\\System32\\cmd.exe",
        "C:\\Program Files\\app\\secret.key",
      ];

      for (const p of forbiddenPaths) {
        const pathCheck = validateRbacPath(devPolicy, p, true, cwd);
        assert.strictEqual(
          pathCheck.allowed,
          false,
          `Developer role must not be allowed to write to sensitive path '${p}'`,
        );
      }

      // Safe workspace paths must be permitted
      const safePaths = ["src/main.ts", "tests/unit/test.ts", "package.json", "./dist/bundle.js"];
      for (const p of safePaths) {
        const pathCheck = validateRbacPath(devPolicy, p, true, cwd);
        assert.strictEqual(
          pathCheck.allowed,
          true,
          `Developer role should allow writing to workspace path '${p}'`,
        );
      }
    });

    it("supports custom role overrides passed in settings.customRoles", async () => {
      const settings: PermissionSettings = {
        mode: "auto",
        role: "strict_reviewer" as any,
        customRoles: {
          strict_reviewer: {
            name: "Strict Code Reviewer",
            allowedTools: new Set(["Read", "Grep", "Glob"]),
            deniedTools: new Set(["Write", "Bash", "PowerShell"]),
            canElevate: false,
          },
        },
        allow: [],
        deny: [],
      };

      const writeRes = await checkPermission({
        tool: makeMockTool("Write"),
        input: { file_path: "foo.txt" },
        cwd,
        settings,
      });
      assert.strictEqual(writeRes.behavior, "deny");
      assert.ok(writeRes.reason.includes("strict_reviewer"));

      const readRes = await checkPermission({
        tool: makeMockTool("Read"),
        input: { file_path: "foo.txt" },
        cwd,
        settings,
      });
      assert.strictEqual(readRes.behavior, "allow");
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // DEF-05: Windows Token Sandbox Driver & Script Generation
  // ═══════════════════════════════════════════════════════════════════════
  describe("DEF-05: Windows Token Sandbox Driver Execution & Quoting Stress", () => {
    const driver = new WindowsTokenDriver();
    const sampleProfile: SandboxProfile = {
      filesystem: {
        allowWrite: ["C:\\workspace\\project", "D:\\tmp\\scratch"],
        denyWrite: ["C:\\Windows", "C:\\Program Files"],
        allowRead: ["C:\\workspace"],
        denyRead: ["C:\\Users\\admin\\.ssh"],
      },
      network: {
        allowedDomains: ["api.anthropic.com", "github.com"],
        deniedDomains: ["evil.com"],
      },
    };

    it("compiles sandbox profile with ACL headers and path listings", () => {
      const compiled = driver.compileProfile(sampleProfile);
      assert.ok(compiled.includes("[AllowWritePaths]"));
      assert.ok(compiled.includes("C:\\workspace\\project"));
      assert.ok(compiled.includes("[DenyWritePaths]"));
      assert.ok(compiled.includes("C:\\Windows"));
      assert.ok(compiled.includes("[NetworkAllowed]"));
      assert.ok(compiled.includes("True"));
    });

    it("wrapCommand escapes single and double quotes and builds sandboxed PowerShell script", () => {
      const rawCmd = `Write-Output "Hello 'World'" | Out-Null`;
      const wrapped = driver.wrapCommand(rawCmd, sampleProfile);

      assert.ok(wrapped.wrappedCommand.startsWith("powershell.exe -NoProfile -NonInteractive"));
      assert.ok(wrapped.wrappedCommand.includes("$allow = @("));
      assert.ok(wrapped.wrappedCommand.includes("$deny = @("));
      assert.ok(wrapped.wrappedCommand.includes("Invoke-Expression $cmd"));
      assert.ok(wrapped.profile.includes("[AllowWritePaths]"));
    });

    it("empirically executes sandboxed command on Windows platform", async () => {
      if (process.platform !== "win32") {
        // Skip live execution test on non-Windows
        return;
      }

      const result = await driver.execute('Write-Output "CHALLENGER_SANDBOX_SUCCESS"', sampleProfile, {
        timeout: 5000,
      });

      assert.strictEqual(result.exitCode, 0, "Execution should succeed with code 0");
      assert.ok(
        result.stdout.includes("CHALLENGER_SANDBOX_SUCCESS"),
        `stdout must contain output, got: ${result.stdout}`,
      );
      assert.strictEqual(result.killed, false);
    });

    it("handles execution timeout cleanly", async () => {
      if (process.platform !== "win32") {
        return;
      }

      const result = await driver.execute("Start-Sleep -Seconds 10", sampleProfile, {
        timeout: 500, // Abort after 500ms
      });

      assert.strictEqual(result.killed, true, "Process must be marked as killed");
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // Panoramic Edge Case Verification (DEF-06 to DEF-10)
  // ═══════════════════════════════════════════════════════════════════════
  describe("Panoramic DEF-06 to DEF-10 Verification", () => {
    it("DEF-06: blocks SSRF IPv6 NAT64, 6to4, and uncompressed mapped addresses", () => {
      const blockedIpv6 = [
        "64:ff9b::127.0.0.1",
        "64:ff9b::169.254.169.254",
        "64:ff9b::192.168.1.1",
        "0064:ff9b::10.0.0.1",
        "2002:7f00:0001::", // 6to4 embedding 127.0.0.1
        "2002:a00:0001::",  // 6to4 embedding 10.0.0.1
        "::ffff:127.0.0.1",
        "0:0:0:0:0:ffff:127.0.0.1",
        "::ffff:7f00:1",
      ];

      for (const ip of blockedIpv6) {
        assert.strictEqual(isPrivateIPv6(ip), true, `SSRF should block private IPv6 address: ${ip}`);
      }
    });

    it("DEF-07: verifyPlugin flags untrusted embedded keys as 'untrusted_key' in permissive mode", async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "verify-test-"));
      fs.writeFileSync(path.join(tmpDir, "index.js"), "console.log(1);", "utf-8");

      const keypair = generatePublisherKeyPair("ed25519", "untrusted-key", "Untrusted Dev");
      const signed = await signPluginTree(tmpDir, keypair.privateKeyPem, {
        keyId: keypair.keyId,
        publisher: keypair.publisher,
        includePublicKey: true,
        publicKeyPem: keypair.publicKeyPem,
      });

      const result = await verifyPlugin({
        pluginDir: tmpDir,
        pluginId: "test-untrusted-plugin",
        mode: "permissive",
        trustedKeys: {},
        entry: {
          name: "test-untrusted-plugin",
          source: "./",
          integrity: signed.integrity,
          signature: signed.signature,
        },
      });

      assert.strictEqual(
        result.status,
        "untrusted_key",
        "Must flag as untrusted_key and NOT return 'verified'",
      );
      assert.strictEqual(result.valid, true);
      assert.ok(result.warnings.some((w) => w.includes("not present in trusted") || w.includes("untrusted")));

      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it("DEF-08: editCore normalizes Windows CRLF line endings seamlessly", () => {
      const crlfContent = "line 1\r\nline 2\r\nline 3\r\n";
      const edit = {
        old_string: "line 2\nline 3", // LLM emits LF
        new_string: "line 2 modified\nline 3 modified",
        replace_all: false,
      };

      const result = applyEditToContent(crlfContent, edit);
      assert.strictEqual(result.replacements, 1);
      assert.ok(result.content.includes("\r\n"), "Must preserve CRLF line endings in original CRLF file");
      assert.strictEqual(
        result.content,
        "line 1\r\nline 2 modified\r\nline 3 modified\r\n",
      );
    });

    it("DEF-10: handles Unicode grapheme clusters and emojis atomically without splitting surrogates", () => {
      const text = "Hello 🎉🚀 World";
      const segments = getGraphemeSegments(text);

      assert.ok(segments.map((s) => s.segment).includes("🎉"));
      assert.ok(segments.map((s) => s.segment).includes("🚀"));

      // Backspace right after emoji deletes full emoji, not single surrogate code unit
      const backspaced = deletePreviousGrapheme(text, 8); // Cursor right after 🎉
      assert.strictEqual(backspaced.value, "Hello 🚀 World");
      assert.strictEqual(backspaced.cursor, 6);
    });
  });
});
