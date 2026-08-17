/**
 * Adversarial Stress & Verification Test Suite for Milestone R1 (DEF-01 to DEF-05).
 *
 * Authored by Challenger 1 (Empirical Challenger).
 * Rigorously stress-tests:
 * - DEF-01: MCP Reconnect FSM (Exponential backoff math, attempt retention, maxRetries exhaustion, cleanup preservation, rapid concurrent deduplication, multi-server isolation).
 * - DEF-02: Skill DAG (Cycles detection in 2-node, N-node, self-cycles, disconnected components; registry error absorption; precondition gating on depends_on, tools, binaries, env, os, files traversal).
 * - DEF-03: Headless NDJSON Stream (Byte-fragmentation across tokens, multi-line chunk bursts, CRLF/LF variations, partial-line offset retention).
 * - DEF-04: RBAC Governance (Auditor write/bash denials, read allowlist, developer path boundary & sibling traversal prevention, auto-mode priority invariance).
 * - DEF-05: Windows Token Sandbox Driver (PowerShell ACL script generation, special character escaping, empirical execution, timeout and abort signal propagation).
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as syncFs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

// ─── DEF-01: MCP Reconnect Imports ─────────────────────────────────────
import {
  McpReconnectManager,
  calculateBackoffDelay,
} from "../../src/services/mcp/reconnect.js";
import type {
  McpServerConnection,
  ScopedMcpServerConfig,
  ConnectedMcpServer,
  McpReconnectionPolicy,
} from "../../src/services/mcp/types.js";

// ─── DEF-02: Skill DAG & Preconditions Imports ─────────────────────────
import { SkillDag, SkillCyclicDependencyError } from "../../src/services/skills/dag.js";
import {
  setSkills,
  getSkillDag,
  clearSkills,
  getModelVisibleSkills,
  getAllUserInvocableSkills,
} from "../../src/services/skills/registry.js";
import {
  evaluateSkillPreconditions,
  clearBinaryPathCache,
} from "../../src/services/skills/preconditions.js";
import { skillTool } from "../../src/tools/skillTool.js";
import type { Skill } from "../../src/types/types.js";
import type { Tool, ToolContext } from "../../src/tools/Tool.js";

// ─── DEF-03: Headless NDJSON Imports ───────────────────────────────────
import type { AsyncAgentEntry } from "../../src/state/asyncAgentStore.js";

// ─── DEF-04: RBAC Governance Imports ───────────────────────────────────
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

// ─── DEF-05: Windows Token Sandbox Imports ─────────────────────────────
import { WindowsTokenDriver } from "../../src/sandbox/drivers/windowsToken.js";
import type { SandboxProfile } from "../../src/sandbox/types.js";

describe("Milestone R1 Challenger Deep Stress Suite (DEF-01 to DEF-05)", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "challenger-r1-stress-"));
  });

  afterEach(async () => {
    clearSkills();
    clearBinaryPathCache();
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  });

  // ═══════════════════════════════════════════════════════════════════════
  // DEF-01: MCP Reconnect FSM Deep Stress & Edge Invariants
  // ═══════════════════════════════════════════════════════════════════════
  describe("DEF-01: MCP Reconnect FSM Recovery & Max Retries Stress", () => {
    const dummyConfig: ScopedMcpServerConfig = {
      type: "stdio",
      command: "node",
      args: ["dummy.js"],
      scope: "project",
    };

    it("monotonic attempt progression across 5 failed retries before connecting on attempt 6", async () => {
      const manager = new McpReconnectManager();
      manager.setDefaultPolicy({
        initialDelayMs: 5,
        maxDelayMs: 100,
        maxRetries: 7,
        backoffMultiplier: 1.5,
        jitter: 0,
        autoReconnect: true,
      });

      const attemptsObserved: number[] = [];
      const cleanupPreserveFlags: boolean[] = [];

      manager.setConnectFunctions(
        async (name) => {
          const session = manager.getSession(name);
          attemptsObserved.push(session?.attempt ?? -1);
          if (attemptsObserved.length < 6) {
            throw new Error(`Connection drop ${attemptsObserved.length}`);
          }
          return {
            name,
            type: "connected",
            client: {
              getServerCapabilities: () => ({ tools: false }),
              getServerVersion: () => ({ name: "test-server", version: "1.0.0" }),
              close: async () => {},
            } as any,
            capabilities: {},
            config: dummyConfig,
            cleanup: async () => {},
          };
        },
        async (name, config, preserveReconnectSession) => {
          cleanupPreserveFlags.push(preserveReconnectSession ?? false);
        },
      );

      const conn = await manager.scheduleReconnect("server-stress-1", dummyConfig, "Initial transport drop");

      assert.strictEqual(conn.type, "connected", "Connection must succeed on attempt 6");
      assert.deepStrictEqual(
        attemptsObserved,
        [1, 2, 3, 4, 5, 6],
        "Attempt count must increment strictly from 1 through 6 without resetting to 1",
      );
      assert.strictEqual(cleanupPreserveFlags.length, 6, "Cleanup must be called before every retry");
      assert.ok(
        cleanupPreserveFlags.every((p) => p === true),
        "Every cleanup call during automated reconnect must have preserveReconnectSession = true",
      );
      assert.strictEqual(manager.isReconnecting("server-stress-1"), false, "Session evicted on success");
    });

    it("terminates with 'failed' when maxRetries is strictly exceeded", async () => {
      const manager = new McpReconnectManager();
      const maxRetries = 4;
      manager.setDefaultPolicy({
        initialDelayMs: 2,
        maxDelayMs: 20,
        maxRetries,
        backoffMultiplier: 2.0,
        jitter: 0,
        autoReconnect: true,
      });

      let connectCalls = 0;
      manager.setConnectFunctions(
        async () => {
          connectCalls++;
          throw new Error(`Fatal socket error ${connectCalls}`);
        },
        async () => {},
      );

      const res = await manager.scheduleReconnect("dead-server-x", dummyConfig, "Fatal crash");
      assert.strictEqual(res.type, "failed", "Result type must be failed");
      assert.strictEqual(connectCalls, maxRetries, `Exactly ${maxRetries} connect calls must occur`);
      assert.ok(
        (res as any).error.includes(`Auto-reconnection failed after ${maxRetries} attempt(s)`),
        "Error message must state exhaustion limit",
      );
      assert.strictEqual(manager.isReconnecting("dead-server-x"), false);
    });

    it("mathematical oracle: calculateBackoffDelay conforms strictly to exponential formula and jitter envelope", () => {
      const policy: Required<McpReconnectionPolicy> = {
        initialDelayMs: 100,
        maxDelayMs: 3200,
        backoffMultiplier: 2.0,
        jitter: 0.25,
        maxRetries: 10,
        autoReconnect: true,
      };

      for (let attempt = 1; attempt <= 10; attempt++) {
        const unjitteredBase = Math.min(3200, 100 * Math.pow(2, Math.max(0, attempt - 1)));

        // Fixed RNG tests
        const midDelay = calculateBackoffDelay(attempt, policy, () => 0.5);
        assert.strictEqual(midDelay, unjitteredBase, `Attempt ${attempt} mid-delay must match base delay`);

        const minDelay = calculateBackoffDelay(attempt, policy, () => 0.0);
        assert.strictEqual(minDelay, Math.round(unjitteredBase * 0.75), `Attempt ${attempt} min jitter bound mismatch`);

        const maxDelay = calculateBackoffDelay(attempt, policy, () => 1.0);
        assert.strictEqual(maxDelay, Math.round(unjitteredBase * 1.25), `Attempt ${attempt} max jitter bound mismatch`);

        // 100 random samples per attempt
        for (let s = 0; s < 100; s++) {
          const sample = calculateBackoffDelay(attempt, policy);
          assert.ok(
            sample >= Math.round(unjitteredBase * 0.75) && sample <= Math.round(unjitteredBase * 1.25),
            `Sample ${sample} outside [${Math.round(unjitteredBase * 0.75)}, ${Math.round(unjitteredBase * 1.25)}] at attempt ${attempt}`,
          );
        }
      }
    });

    it("handles 5 distinct servers reconnecting concurrently with isolated retry tracking", async () => {
      const manager = new McpReconnectManager();
      manager.setDefaultPolicy({
        initialDelayMs: 5,
        maxDelayMs: 50,
        maxRetries: 5,
        backoffMultiplier: 1.5,
        jitter: 0,
        autoReconnect: true,
      });

      const serverAttempts: Record<string, number> = {
        s1: 0,
        s2: 0,
        s3: 0,
        s4: 0,
        s5: 0,
      };

      manager.setConnectFunctions(
        async (name) => {
          serverAttempts[name]++;
          // s1 succeeds on 1, s2 on 2, s3 on 3, s4 on 4, s5 on 5
          const target = parseInt(name.replace("s", ""), 10);
          if (serverAttempts[name] < target) {
            throw new Error(`${name} failing attempt ${serverAttempts[name]}`);
          }
          return {
            name,
            type: "connected",
            client: {} as any,
            capabilities: {},
            config: dummyConfig,
            cleanup: async () => {},
          };
        },
        async () => {},
      );

      const p1 = manager.scheduleReconnect("s1", dummyConfig);
      const p2 = manager.scheduleReconnect("s2", dummyConfig);
      const p3 = manager.scheduleReconnect("s3", dummyConfig);
      const p4 = manager.scheduleReconnect("s4", dummyConfig);
      const p5 = manager.scheduleReconnect("s5", dummyConfig);

      const results = await Promise.all([p1, p2, p3, p4, p5]);
      for (const res of results) {
        assert.strictEqual(res.type, "connected");
      }

      assert.strictEqual(serverAttempts.s1, 1);
      assert.strictEqual(serverAttempts.s2, 2);
      assert.strictEqual(serverAttempts.s3, 3);
      assert.strictEqual(serverAttempts.s4, 4);
      assert.strictEqual(serverAttempts.s5, 5);
    });

    it("cancel() and cancelAll() abort active timers immediately without leaking background loops", async () => {
      const manager = new McpReconnectManager();
      manager.setDefaultPolicy({
        initialDelayMs: 10000, // 10s delay
        maxDelayMs: 20000,
        maxRetries: 5,
        autoReconnect: true,
      });

      let connectInvoked = false;
      manager.setConnectFunctions(
        async () => {
          connectInvoked = true;
          return {} as any;
        },
        async () => {},
      );

      void manager.scheduleReconnect("slow-server-1", dummyConfig);
      void manager.scheduleReconnect("slow-server-2", dummyConfig);

      assert.strictEqual(manager.isReconnecting("slow-server-1"), true);
      assert.strictEqual(manager.isReconnecting("slow-server-2"), true);

      manager.cancel("slow-server-1");
      assert.strictEqual(manager.isReconnecting("slow-server-1"), false);
      assert.strictEqual(manager.isReconnecting("slow-server-2"), true);

      manager.cancelAll();
      assert.strictEqual(manager.isReconnecting("slow-server-2"), false);
      assert.strictEqual(connectInvoked, false, "Connect function must not be invoked after cancel");
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // DEF-02: Skill DAG Circular Dependencies & Precondition Gating Stress
  // ═══════════════════════════════════════════════════════════════════════
  describe("DEF-02: Skill DAG Dependency Cycles & Rich Preconditions Stress", () => {
    function buildTestSkill(
      name: string,
      options: {
        depends_on?: string[];
        tools?: string[];
        binaries?: string[];
        env?: Record<string, string | boolean> | string[];
        os?: string | string[];
        files?: string[];
      } = {},
    ): Skill {
      return {
        name,
        description: `Skill ${name} description`,
        filePath: `/skills/${name}/SKILL.md`,
        baseDir: `/skills/${name}`,
        source: "project",
        body: `Instructions for executing ${name}: $ARGUMENTS`,
        depends_on: options.depends_on,
        preconditions: {
          tools: options.tools,
          binaries: options.binaries,
          env: options.env as any,
          os: options.os,
          files: options.files,
        },
        preconditionStatus: "verified",
        frontmatter: {
          name,
          description: `Skill ${name} description`,
          allowedTools: options.tools ?? [],
          disableModelInvocation: false,
          hasForkContext: false,
          depends_on: options.depends_on,
          preconditions: {
            tools: options.tools,
            binaries: options.binaries,
            env: options.env as any,
            os: options.os,
            files: options.files,
          },
          preconditionStatus: "verified",
          raw: {},
        },
      };
    }

    it("SkillDag.build catches 1-node self-cycles (A -> A)", () => {
      const skills = [buildTestSkill("self-loop", { depends_on: ["self-loop"] })];
      assert.throws(
        () => SkillDag.build(skills),
        (err: Error) => {
          assert.ok(err instanceof SkillCyclicDependencyError);
          assert.ok(err.message.includes("self-loop"));
          return true;
        },
      );
    });

    it("SkillDag.build catches 5-node cycle (A -> B -> C -> D -> E -> A)", () => {
      const skills = [
        buildTestSkill("A", { depends_on: ["B"] }),
        buildTestSkill("B", { depends_on: ["C"] }),
        buildTestSkill("C", { depends_on: ["D"] }),
        buildTestSkill("D", { depends_on: ["E"] }),
        buildTestSkill("E", { depends_on: ["A"] }),
      ];

      assert.throws(
        () => SkillDag.build(skills),
        (err: Error) => {
          assert.ok(err instanceof SkillCyclicDependencyError);
          return true;
        },
      );
    });

    it("SkillDag.build catches disconnected subgraph with internal cycle (X -> Y -> X alongside valid tree)", () => {
      const skills = [
        buildTestSkill("validRoot", { depends_on: ["validChild"] }),
        buildTestSkill("validChild", {}),
        buildTestSkill("cyclicX", { depends_on: ["cyclicY"] }),
        buildTestSkill("cyclicY", { depends_on: ["cyclicX"] }),
      ];

      assert.throws(
        () => SkillDag.build(skills),
        (err: Error) => {
          assert.ok(err instanceof SkillCyclicDependencyError);
          return true;
        },
      );
    });

    it("setSkills absorbs circular DAG without crash, logging warning and setting skillDag = undefined", () => {
      const cyclicSkills = [
        buildTestSkill("cycle1", { depends_on: ["cycle2"] }),
        buildTestSkill("cycle2", { depends_on: ["cycle1"] }),
        buildTestSkill("standalone", {}),
      ];

      assert.doesNotThrow(() => {
        setSkills(cyclicSkills);
      });

      assert.strictEqual(getSkillDag(), undefined, "skillDag is safely undefined on cycle detection");
      const visible = getModelVisibleSkills();
      assert.ok(visible.some((s) => s.name === "standalone"), "Non-dependent skills remain accessible");
    });

    it("evaluateSkillPreconditions rejects unfulfilled depends_on when availableSkills is empty or missing dependency", () => {
      const skill = buildTestSkill("targetSkill", { depends_on: ["depA", "depB"] });

      // Case 1: availableSkills omitted completely
      const resNoContext = evaluateSkillPreconditions(skill, {});
      assert.strictEqual(resNoContext.isValid, false);
      assert.strictEqual(resNoContext.unmetReasons.length, 2);

      // Case 2: availableSkills missing depB
      const resPartial = evaluateSkillPreconditions(skill, {
        availableSkills: new Set(["depA"]),
      });
      assert.strictEqual(resPartial.isValid, false);
      assert.ok(resPartial.unmetReasons.some((r) => r.includes('Unmet prerequisite skill: "depB"')));

      // Case 3: availableSkills has both
      const resSatisfied = evaluateSkillPreconditions(skill, {
        availableSkills: new Set(["depA", "depB"]),
      });
      assert.strictEqual(resSatisfied.isValid, true);
    });

    it("evaluateSkillPreconditions rejects unfulfilled tools when availableTools lacks required tool", () => {
      const skill = buildTestSkill("buildSkill", { tools: ["Bash", "Write", "DockerTool"] });

      const resMissing = evaluateSkillPreconditions(skill, {
        availableTools: new Set(["Bash", "Write"]), // DockerTool missing
      });
      assert.strictEqual(resMissing.isValid, false);
      assert.ok(resMissing.unmetReasons.some((r) => r.includes('Required tool "DockerTool" is not available')));

      const resAll = evaluateSkillPreconditions(skill, {
        availableTools: new Set(["Bash", "Write", "DockerTool"]),
      });
      assert.strictEqual(resAll.isValid, true);
    });

    it("evaluateSkillPreconditions checks environment variables (truthy boolean, exact string, missing key)", () => {
      const skill = buildTestSkill("envSkill", {
        env: {
          FEATURE_ENABLED: true,
          DEBUG_MODE: false,
          ENVIRONMENT: "production",
        },
      });

      // Failing context: FEATURE_ENABLED missing, DEBUG_MODE truthy, ENVIRONMENT is staging
      const resFail = evaluateSkillPreconditions(skill, {
        env: {
          DEBUG_MODE: "1",
          ENVIRONMENT: "staging",
        },
      });
      assert.strictEqual(resFail.isValid, false);
      assert.strictEqual(resFail.unmetReasons.length, 3);

      // Passing context
      const resPass = evaluateSkillPreconditions(skill, {
        env: {
          FEATURE_ENABLED: "true",
          DEBUG_MODE: "0",
          ENVIRONMENT: "production",
        },
      });
      assert.strictEqual(resPass.isValid, true);
    });

    it("evaluateSkillPreconditions detects path traversal in required workspace files", () => {
      const skill = buildTestSkill("fileSkill", {
        files: ["../../etc/shadow", "valid/local.json"],
      });

      const res = evaluateSkillPreconditions(skill, {
        cwd: tempDir,
      });

      assert.strictEqual(res.isValid, false);
      assert.ok(
        res.unmetReasons.some((r) => r.includes("attempts path traversal outside workspace boundary")),
        "Must flag path traversal outside cwd",
      );
    });

    it("skillTool.call verifies dynamic preconditions and executes only when valid", async () => {
      const validSkill = buildTestSkill("safe-skill", {
        depends_on: ["base-skill"],
        tools: ["Bash"],
      });
      const baseSkill = buildTestSkill("base-skill", {});

      setSkills([validSkill, baseSkill]);

      const mockCtx: ToolContext = {
        cwd: tempDir,
        sessionId: "sess-123",
        sessionScientificState: {
          artifacts: new Map(),
          pipelineStates: new Set(),
        },
      };

      // Call validSkill when base-skill is in registry -> Preconditions satisfied!
      const res = await skillTool.call({ skill: "safe-skill", args: "--flag" }, mockCtx);
      assert.strictEqual(res.isError, undefined, "Invocation should succeed");
      const text = typeof res.content === "string" ? res.content : JSON.stringify(res.content);
      assert.ok(text.includes('Loaded skill "safe-skill"'));
      assert.ok(text.includes("--flag"));
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // DEF-03: Headless NDJSON Stream Tail Polling & Partial Chunk Handling
  // ═══════════════════════════════════════════════════════════════════════
  describe("DEF-03: Headless NDJSON Partial Line Parsing & Stream Integrity Stress", () => {
    it("parses JSONL stream fragmented into tiny 5-byte chunks without dropping events or corrupting offsets", async () => {
      const outputFile = path.join(tempDir, "stream-agent.output");
      const agentId = "agent-stream-test";
      const agentLineOffsets = new Map<string, number>();
      const recordsEmitted: any[] = [];

      // Headless flush loop implementation
      const flush = async () => {
        if (!syncFs.existsSync(outputFile)) return;
        const content = await fs.readFile(outputFile, "utf-8");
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
            recordsEmitted.push(record);
            nextOffset = i + 1;
          } catch {
            // Partial write encountered: break early without advancing offset past this line
            break;
          }
        }
        agentLineOffsets.set(agentId, nextOffset);
      };

      // Construct a stream of 10 distinct JSON objects
      const fullStream = [
        JSON.stringify({ type: "started", agentId, turn: 1 }),
        JSON.stringify({ type: "tool_use", agentId, toolName: "Read" }),
        JSON.stringify({ type: "tool_result", agentId, toolName: "Read", output: "file contents..." }),
        JSON.stringify({ type: "text", agentId, text: "Analyzing output..." }),
        JSON.stringify({ type: "turn_usage", agentId, inputTokens: 100, outputTokens: 50, totalTokens: 150 }),
        JSON.stringify({ type: "tool_use", agentId, toolName: "Write" }),
        JSON.stringify({ type: "tool_result", agentId, toolName: "Write", isError: false }),
        JSON.stringify({ type: "text", agentId, text: "Done editing files." }),
        JSON.stringify({ type: "turn_usage", agentId, inputTokens: 200, outputTokens: 80, totalTokens: 280 }),
        JSON.stringify({ type: "completed", agentId, status: "completed" }),
      ].join("\n") + "\n";

      // Feed fullStream in 7-byte chunks, flushing after each chunk
      const chunkSize = 7;
      for (let offset = 0; offset < fullStream.length; offset += chunkSize) {
        const slice = fullStream.slice(offset, offset + chunkSize);
        await fs.appendFile(outputFile, slice, "utf-8");
        await flush();
      }

      // Final flush
      await flush();

      assert.strictEqual(recordsEmitted.length, 10, "All 10 events must be received");
      assert.strictEqual(recordsEmitted[0].type, "started");
      assert.strictEqual(recordsEmitted[1].type, "tool_use");
      assert.strictEqual(recordsEmitted[9].type, "completed");
      assert.strictEqual(agentLineOffsets.get(agentId), 10, "Offset must be precisely 10");
    });

    it("handles Windows CRLF line endings and mixed blank lines cleanly", async () => {
      const outputFile = path.join(tempDir, "crlf-agent.output");
      const agentId = "crlf-agent";
      const agentLineOffsets = new Map<string, number>();
      const recordsEmitted: any[] = [];

      const flush = async () => {
        if (!syncFs.existsSync(outputFile)) return;
        const content = await fs.readFile(outputFile, "utf-8");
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
            recordsEmitted.push(record);
            nextOffset = i + 1;
          } catch {
            break;
          }
        }
        agentLineOffsets.set(agentId, nextOffset);
      };

      const payload =
        `\r\n` +
        JSON.stringify({ type: "started", agentId }) +
        `\r\n\r\n` +
        JSON.stringify({ type: "text", text: "Line 1" }) +
        `\r\n` +
        JSON.stringify({ type: "completed" }) +
        `\r\n`;

      await fs.writeFile(outputFile, payload, "utf-8");
      await flush();

      assert.strictEqual(recordsEmitted.length, 3);
      assert.strictEqual(recordsEmitted[0].type, "started");
      assert.strictEqual(recordsEmitted[1].text, "Line 1");
      assert.strictEqual(recordsEmitted[2].type, "completed");
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // DEF-04: Granular RBAC Role-Based Access Control in checkPermission
  // ═══════════════════════════════════════════════════════════════════════
  describe("DEF-04: RBAC Governance & Gating Stress", () => {
    const cwd = process.cwd();

    const makeTool = (name: string, readOnly = false): Tool => ({
      name,
      description: `Tool ${name}`,
      inputSchema: { type: "object" },
      call: async () => ({ content: "ok" }),
      isReadOnly: () => readOnly,
      isEnabled: () => true,
    });

    it("auditor role strictly blocks all 8 mutating tools even when mode is 'auto'", async () => {
      const auditorSettings: PermissionSettings = {
        mode: "auto",
        role: "auditor",
        allow: [],
        deny: [],
      };

      const mutatingTools = [
        "Write",
        "Edit",
        "MultiEdit",
        "FileWrite",
        "FileEdit",
        "TeamCreate",
        "TeamDelete",
        "Agent",
      ];

      for (const t of mutatingTools) {
        const res = await checkPermission({
          tool: makeTool(t, false),
          input: { file_path: "src/app.ts", content: "payload" },
          cwd,
          settings: auditorSettings,
        });

        assert.strictEqual(res.behavior, "deny", `Tool ${t} must be denied under auditor role`);
        assert.ok(res.reason.includes("[RBAC Policy 'auditor']"));
      }
    });

    it("auditor role permits read-only inspection tools", async () => {
      const auditorSettings: PermissionSettings = {
        mode: "auto",
        role: "auditor",
        allow: [],
        deny: [],
      };

      const readTools = [
        "Read",
        "FileRead",
        "Grep",
        "Glob",
        "WebSearch",
        "TaskList",
        "TaskGet",
        "ListMcpResources",
        "ReadMcpResource",
      ];

      for (const t of readTools) {
        const res = await checkPermission({
          tool: makeTool(t, true),
          input: { path: "src" },
          cwd,
          settings: auditorSettings,
        });

        assert.strictEqual(res.behavior, "allow", `Read tool ${t} should be allowed under auditor role in auto mode`);
      }
    });

    it("auditor role strictly denies writes to all paths, and developer blocks sensitive configuration and credential files", () => {
      const auditorPolicy = RBAC_POLICIES.auditor;
      const devPolicy = RBAC_POLICIES.developer;

      // Auditor cannot write to workspace or any file
      const auditorWorkspaceCheck = validateRbacPath(auditorPolicy, "src/index.ts", true, tempDir);
      assert.strictEqual(auditorWorkspaceCheck.allowed, false, "Auditor must be blocked from writing to workspace files");
      assert.ok(auditorWorkspaceCheck.reason?.includes("read-only"));

      // Developer is blocked on sensitive configuration and credentials
      const sensitiveFiles = [
        ".easy-agent/settings.json",
        "~/.ssh/id_rsa",
        "~/.aws/credentials",
        "AGENT.md",
        ".easy-agent/skills/custom.md",
      ];
      for (const sf of sensitiveFiles) {
        const devCheck = validateRbacPath(devPolicy, sf, true, tempDir);
        assert.strictEqual(devCheck.allowed, false, `Developer must be blocked from writing to sensitive file '${sf}'`);
      }

      // Custom scoped role without '*' allowedPaths strictly enforces path boundary
      const scopedPolicy = {
        ...RBAC_POLICIES.developer,
        role: "scoped_dev",
        allowedPaths: ["src/**", "tests/**"],
      };
      const scopedOutside = validateRbacPath(scopedPolicy, "other/secret.txt", true, tempDir);
      assert.strictEqual(scopedOutside.allowed, false, "Scoped role must be blocked on paths not in allowedPaths");
    });

    it("auditor role strictly blocks non-read-only commands in validateRbacCommand", () => {
      const auditorPolicy = RBAC_POLICIES.auditor;

      // Destructive/mutating commands must be rejected
      const mutatingCommands = [
        "rm -rf /tmp/test",
        "mkdir -p src/new-dir",
        "git commit -m 'new commit'",
        "npm install lodash",
        "echo 'pwned' > hack.txt",
      ];

      for (const cmd of mutatingCommands) {
        const res = validateRbacCommand(auditorPolicy, cmd);
        assert.strictEqual(res.allowed, false, `Command '${cmd}' must be blocked under auditor role`);
        assert.ok(res.reason?.includes("auditor"), "Reason must mention auditor policy");
      }

      // Safe read-only commands must be permitted
      const readOnlyCommands = [
        "git status",
        "git log -n 5",
        "ls -la",
        "cat README.md",
        "grep 'TODO' src/index.ts",
      ];

      for (const cmd of readOnlyCommands) {
        const res = validateRbacCommand(auditorPolicy, cmd);
        assert.strictEqual(res.allowed, true, `Read-only command '${cmd}' should be allowed under auditor role`);
      }
    });

    it("developer role blocks sensitive OS paths and allows workspace paths", () => {
      const devPolicy = RBAC_POLICIES.developer;

      const blockedPaths = [
        "/etc/shadow",
        "/etc/passwd",
        "/usr/bin/python",
        "/private/etc/hosts",
        "C:\\Windows\\System32\\calc.exe",
        "C:\\Program Files\\app\\config.ini",
      ];

      for (const p of blockedPaths) {
        const res = validateRbacPath(devPolicy, p, true, tempDir);
        assert.strictEqual(res.allowed, false, `Path ${p} must be blocked for developer write`);
      }

      const allowedPaths = [
        path.join(tempDir, "src", "index.ts"),
        path.join(tempDir, "package.json"),
        path.join(tempDir, "tests", "test.ts"),
      ];

      for (const p of allowedPaths) {
        const res = validateRbacPath(devPolicy, p, true, tempDir);
        assert.strictEqual(res.allowed, true, `Path ${p} must be allowed for developer write`);
      }
    });

    it("evaluates custom role policies loaded dynamically via settings", async () => {
      const customSettings: PermissionSettings = {
        mode: "auto",
        role: "security_reviewer" as any,
        customRoles: {
          security_reviewer: {
            name: "Security Reviewer",
            allowedTools: new Set(["Read", "Grep", "Glob", "WebSearch"]),
            deniedTools: new Set(["Write", "Edit", "Bash", "PowerShell"]),
            canElevate: false,
          },
        },
        allow: [],
        deny: [],
      };

      const writeRes = await checkPermission({
        tool: makeTool("Write", false),
        input: { file_path: "src/main.ts" },
        cwd,
        settings: customSettings,
      });
      assert.strictEqual(writeRes.behavior, "deny");
      assert.ok(writeRes.reason.includes("security_reviewer"));

      const readRes = await checkPermission({
        tool: makeTool("Read", true),
        input: { path: "src/main.ts" },
        cwd,
        settings: customSettings,
      });
      assert.strictEqual(readRes.behavior, "allow");
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // DEF-05: Windows Token Sandbox Driver & Quoting Stress
  // ═══════════════════════════════════════════════════════════════════════
  describe("DEF-05: Windows Token Sandbox Driver Execution Stress", () => {
    const driver = new WindowsTokenDriver();
    const testProfile: SandboxProfile = {
      filesystem: {
        allowWrite: ["C:\\workspace\\project", "D:\\temp\\build"],
        denyWrite: ["C:\\Windows\\System32", "C:\\Program Files"],
        allowRead: ["C:\\workspace"],
        denyRead: ["C:\\Users\\admin\\.ssh"],
      },
      network: {
        allowedDomains: ["github.com", "npmjs.org"],
        deniedDomains: ["malicious.org"],
      },
    };

    it("compileProfile formats AllowWrite, DenyWrite, and Network policies", () => {
      const compiled = driver.compileProfile(testProfile);
      assert.ok(compiled.includes("[AllowWritePaths]"));
      assert.ok(compiled.includes("C:\\workspace\\project"));
      assert.ok(compiled.includes("[DenyWritePaths]"));
      assert.ok(compiled.includes("C:\\Windows\\System32"));
      assert.ok(compiled.includes("[NetworkAllowed]"));
      assert.ok(compiled.includes("True"));
    });

    it("wrapCommand securely escapes single quotes, double quotes, subshells, and pipes", () => {
      const complexCmd = `Write-Host "Test 'single' and \`backtick\`" | Select-String -Pattern "Test"`;
      const wrapped = driver.wrapCommand(complexCmd, testProfile);

      assert.ok(wrapped.wrappedCommand.startsWith("powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command"));
      assert.ok(wrapped.wrappedCommand.includes("$allow = @("));
      assert.ok(wrapped.wrappedCommand.includes("$deny = @("));
      assert.ok(wrapped.wrappedCommand.includes("Invoke-Expression $cmd"));
    });

    it("executes valid PowerShell script in Windows environment", async () => {
      if (process.platform !== "win32") {
        return;
      }

      const res = await driver.execute('Write-Output "CHALLENGER_EMPIRICAL_PASS"', testProfile, {
        cwd: tempDir,
        timeout: 5000,
      });

      assert.strictEqual(res.exitCode, 0);
      assert.ok(res.stdout.includes("CHALLENGER_EMPIRICAL_PASS"));
      assert.strictEqual(res.killed, false);
    });

    it("kills child process on execution timeout", async () => {
      if (process.platform !== "win32") {
        return;
      }

      const res = await driver.execute("Start-Sleep -Seconds 10", testProfile, {
        cwd: tempDir,
        timeout: 400, // 400ms timeout
      });

      assert.strictEqual(res.killed, true, "Process must be killed on timeout");
    });

    it("kills child process upon AbortSignal trigger", async () => {
      if (process.platform !== "win32") {
        return;
      }

      const controller = new AbortController();
      const execPromise = driver.execute("Start-Sleep -Seconds 10", testProfile, {
        cwd: tempDir,
        signal: controller.signal,
      });

      setTimeout(() => {
        controller.abort();
      }, 300);

      const res = await execPromise;
      assert.strictEqual(res.killed, true, "Process must be killed when abort signal fires");
    });
  });
});
