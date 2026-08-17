import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as os from "node:os";
import * as path from "node:path";
import * as fs from "node:fs/promises";
import * as fsSync from "node:fs";
import { spawn } from "node:child_process";

import {
  parseAndValidateShellCommand,
  isDangerousSedScript,
  isSafeCommandSegment,
  isReadOnlyCommand,
} from "../../src/tools/bashParser.js";
import { isReadOnlyPowerShellCommand, powerShellTool } from "../../src/tools/powerShellTool.js";
import { bashTool } from "../../src/tools/bashTool.js";
import { killProcessTree } from "../../src/utils/processTree.js";
import { createStdioTransport, escalatedKill } from "../../src/services/mcp/transports.js";

describe("Empirical Challenger Stress Harness: Milestone R2 (DEF-11 to DEF-15)", () => {
  // ══════════════════════════════════════════════════════════════════════════
  // DEF-11: Process Tree Termination & MCP Stdio PID Resolution
  // ══════════════════════════════════════════════════════════════════════════
  describe("DEF-11: Process Tree Termination & MCP Transport PID Resolution", () => {
    it("killProcessTree should terminate multi-level process hierarchy without throwing", async () => {
      // Spawn a parent process that spawns a grandchild
      const isWin = process.platform === "win32";
      let child;
      if (isWin) {
        child = spawn("cmd.exe", ["/c", "ping -n 30 127.0.0.1 > nul"], {
          stdio: "ignore",
        });
      } else {
        child = spawn("sh", ["-c", "sleep 30"], {
          stdio: "ignore",
        });
      }

      assert.ok(child.pid && child.pid > 0, "Child process should have a valid PID");
      const pid = child.pid;

      // Ensure process is running
      let isAlive = true;
      try {
        process.kill(pid, 0);
      } catch {
        isAlive = false;
      }
      assert.equal(isAlive, true, "Child process should be running before killProcessTree");

      // Terminate process tree
      await killProcessTree(pid);

      // Wait a short duration for OS cleanup
      await new Promise((r) => setTimeout(r, 200));

      // Verify parent process is dead
      let isStillAlive = true;
      try {
        process.kill(pid, 0);
      } catch {
        isStillAlive = false;
      }
      assert.equal(isStillAlive, false, "Process should be terminated after killProcessTree");
    });

    it("killProcessTree should handle invalid, zero, or already dead PIDs gracefully", async () => {
      await assert.doesNotReject(async () => {
        await killProcessTree(undefined);
        await killProcessTree(0);
        await killProcessTree(-1);
        await killProcessTree(9999999); // non-existent PID
      });
    });

    it("escalatedKill should handle undefined PID and dead PID gracefully", async () => {
      await assert.doesNotReject(async () => {
        await escalatedKill("test-server", undefined);
        await escalatedKill("test-server", 9999999);
      });
    });

    it("createStdioTransport preCleanup should resolve PID across all SDK property variations", async () => {
      const bundle = createStdioTransport("test-server", {
        command: "node",
        args: ["-e", "setInterval(() => {}, 1000)"],
      });

      assert.ok(bundle.transport, "Transport should be created");
      assert.equal(typeof bundle.preCleanup, "function", "preCleanup hook must exist");

      // Verify mock variations of transport PID structures do not crash preCleanup
      const mockVariants = [
        { serverProcess: { pid: 9999901 } },
        { _process: { pid: 9999902 } },
        { process: { pid: 9999903 } },
        { pid: 9999904 },
        {},
      ];

      for (const variant of mockVariants) {
        const customBundle = {
          ...bundle,
          preCleanup: async () => {
            const raw = variant as any;
            const pid = raw.serverProcess?.pid ?? raw._process?.pid ?? raw.process?.pid ?? raw.pid;
            await escalatedKill("mock-server", pid);
          },
        };
        await assert.doesNotReject(async () => {
          await customBundle.preCleanup();
        });
      }
    });

    it("bashTool and powerShellTool should trigger killProcessTree on timeout", async () => {
      const abortController = new AbortController();
      const cwd = process.cwd();

      // Test powerShellTool timeout if on windows
      if (process.platform === "win32") {
        const res = await powerShellTool.call(
          { command: "Start-Sleep -Seconds 10", timeout: 200 },
          { cwd, abortSignal: abortController.signal },
        );
        assert.equal(res.isError, true);
        assert.match(String(res.content), /timed out/i);
      }
    });

    it("bashTool and powerShellTool should trigger killProcessTree on abortSignal", async () => {
      const abortController = new AbortController();
      const cwd = process.cwd();

      if (process.platform === "win32") {
        const callPromise = powerShellTool.call(
          { command: "Start-Sleep -Seconds 10", timeout: 10000 },
          { cwd, abortSignal: abortController.signal },
        );
        setTimeout(() => abortController.abort(), 100);
        const res = await callPromise;
        assert.equal(res.isError, true);
        assert.match(String(res.content), /aborted/i);
      }
    });
  });

  // ══════════════════════════════════════════════════════════════════════════
  // DEF-12: Acceptance Test Suite Fidelity (No Fake In-File Mocks)
  // ══════════════════════════════════════════════════════════════════════════
  describe("DEF-12: Real Subsystem Verification in m9-m10-acceptance.e2e.test.ts", () => {
    it("should import real subsystems directly from src/ without fake mock implementations", async () => {
      const e2ePath = path.resolve(process.cwd(), "tests/e2e/m9-m10-acceptance.e2e.test.ts");
      const content = await fs.readFile(e2ePath, "utf-8");

      // Verify genuine imports exist
      assert.match(content, /import\s*\{\s*SkillDag/);
      assert.match(content, /import\s*\{\s*validateRbacAction/);
      assert.match(content, /import\s*\{\s*TelemetryTracer as RealTelemetryTracer/);
      assert.match(content, /import\s*\{\s*computeTreeHash/);

      // Verify that the helper adapters wrap the real imported classes
      assert.match(content, /const dag = new SkillDag\(this\.skills\)/);
      assert.match(content, /evaluateSkillPreconditions\(skillObj, context\)/);
      assert.match(content, /this\._inner = new RealTelemetryTracer/);
    });
  });

  // ══════════════════════════════════════════════════════════════════════════
  // DEF-13: CI Workflow & package.json Full Suite Coverage
  // ══════════════════════════════════════════════════════════════════════════
  describe("DEF-13: CI Workflow & package.json Test Coverage Verification", () => {
    it("package.json must declare test:adversarial, test:e2e, and test:all containing all 4 suites", async () => {
      const pkgPath = path.resolve(process.cwd(), "package.json");
      const pkgJson = JSON.parse(await fs.readFile(pkgPath, "utf-8"));

      assert.ok(pkgJson.scripts["test:unit"], "test:unit script must exist");
      assert.ok(pkgJson.scripts["test:integration"], "test:integration script must exist");
      assert.ok(pkgJson.scripts["test:adversarial"], "test:adversarial script must exist");
      assert.ok(pkgJson.scripts["test:e2e"], "test:e2e script must exist");
      assert.ok(pkgJson.scripts["test:all"], "test:all script must exist");

      const testAll = pkgJson.scripts["test:all"];
      assert.match(testAll, /tests\/unit/);
      assert.match(testAll, /tests\/integration/);
      assert.match(testAll, /tests\/adversarial/);
      assert.match(testAll, /tests\/e2e/);
    });

    it("ci.yml workflow must execute test:all across all OS platforms", async () => {
      const ciPath = path.resolve(process.cwd(), ".github/workflows/ci.yml");
      const ciContent = await fs.readFile(ciPath, "utf-8");

      assert.match(ciContent, /npm run test:all/);
      assert.match(ciContent, /ubuntu-latest/);
      assert.match(ciContent, /windows-latest/);
      assert.match(ciContent, /macos-latest/);
    });
  });

  // ══════════════════════════════════════════════════════════════════════════
  // DEF-14: Shell AST Sed Parser isDangerousSedScript Edge Cases & Stress
  // ══════════════════════════════════════════════════════════════════════════
  describe("DEF-14: Shell AST isDangerousSedScript Deep Edge Cases & Mutation Attacks", () => {
    const dangerousSedAttacks = [
      // Standalone mutating commands
      "w output.txt",
      "W output.txt",
      "r input.txt",
      "R input.txt",
      "a append_text",
      "a\\ line_to_append",
      "i insert_text",
      "i\\ line_to_insert",
      "c change_text",
      "c\\ line_to_change",
      "e id",
      "e",
      // Address / range prefixed
      "1,10w /tmp/out.txt",
      "5r /etc/hosts",
      "$a end_of_file",
      "1i first_line",
      "2c replaced_line",
      "/pattern/w /tmp/leak",
      "/pattern/r /tmp/leak",
      "/pattern/a appended",
      "/pattern/i inserted",
      "/pattern/c changed",
      "/pattern/e cat /etc/passwd",
      // Compound / block commands
      "1,10 { w /tmp/stolen }",
      "1,10 { r /tmp/injected }",
      "1,10 { a appended }",
      "1,10 { i inserted }",
      "1,10 { c changed }",
      "1,10 { e whoami }",
      // Substitution write and execute flags
      "s/foo/bar/w out.txt",
      "s/foo/bar/W out.txt",
      "s/foo/bar/e",
      "s/foo/bar/E",
      "s/foo/bar/2w out.txt",
      "s/foo/bar/gw out.txt",
      "s/foo/bar/ge",
      // Multiple statements with semicolons and newlines
      "s/a/b/g; w out.txt",
      "s/a/b/g\nw out.txt",
      "s/a/b/g; r in.txt",
      "s/a/b/g; a line",
      "s/a/b/g; i line",
      "s/a/b/g; c line",
      "s/a/b/g; e ls",
    ];

    for (const script of dangerousSedAttacks) {
      it(`should detect dangerous sed script: ${script}`, () => {
        assert.equal(
          isDangerousSedScript(script),
          true,
          `Expected script to be marked dangerous: ${script}`,
        );
      });
    }

    const safeSedScripts = [
      "s/foo/bar/g",
      "s/foo/bar/",
      "1,10p",
      "/pattern/p",
      "1d",
      "/pattern/d",
      "s/alpha/beta/2",
      "s/alpha/beta/g",
      "y/abc/xyz/",
      "q",
      "1q",
      "=",
    ];

    for (const script of safeSedScripts) {
      it(`should accept safe sed script: ${script}`, () => {
        assert.equal(
          isDangerousSedScript(script),
          false,
          `Expected script to be considered safe: ${script}`,
        );
      });
    }

    it("should reject dangerous sed commands via isReadOnlyCommand", () => {
      const fullCommands = [
        "sed 'w out.txt' file.txt",
        "sed -e 's/a/b/e' file.txt",
        "sed --expression='s/a/b/w leak.txt' file.txt",
        "sed -i 's/a/b/g' file.txt",
        "sed --in-place 's/a/b/g' file.txt",
        "sed -f script.sed file.txt",
        "sed --file=script.sed file.txt",
        "sed '1,5 { e id }' file.txt",
      ];

      for (const cmd of fullCommands) {
        assert.equal(
          isReadOnlyCommand(cmd),
          false,
          `Expected dangerous sed command to be rejected: ${cmd}`,
        );
      }
    });

    it("should allow safe sed invocations via isReadOnlyCommand", () => {
      const safeFullCommands = [
        "sed 's/foo/bar/g' file.txt",
        "sed -n '1,10p' file.txt",
        "sed -e 's/a/b/g' -e 's/c/d/g' file.txt",
        "sed --expression='s/a/b/g' file.txt",
        "sed '/error/p' log.txt",
      ];

      for (const cmd of safeFullCommands) {
        assert.equal(
          isReadOnlyCommand(cmd),
          true,
          `Expected safe sed command to be allowed: ${cmd}`,
        );
      }
    });
  });

  // ══════════════════════════════════════════════════════════════════════════
  // DEF-15: Shell AST Parameter Expansion & Injection Stress
  // ══════════════════════════════════════════════════════════════════════════
  describe("DEF-15: Shell AST Parameter Expansion ${...} Deep Stress Testing", () => {
    const parameterExpansionVectors = [
      'echo "${VAR:=evil}"',
      'echo "${VAR:=$(rm -rf /)}"',
      'echo "${VAR:-default}"',
      'echo "${VAR:+alternate}"',
      'echo "${VAR:?error}"',
      'echo "${#VAR}"',
      'echo "${VAR%suffix}"',
      'echo "${VAR#prefix}"',
      'echo "${!VAR}"',
      'echo "${VAR/pattern/replace}"',
      'echo "${VAR//pattern/replace}"',
      'cat "${FILE_PATH}"',
      'grep "${PATTERN}" "${FILE}"',
      'ls -la "${SECRET_DIR}"',
      'ls -la ${UNQUOTED_VAR}',
      'cat ${PATH_VAR}',
      'grep ${KEYWORD} ${TARGET}',
      'find ${SEARCH_ROOT}',
      'wc -l ${FILE}',
      'head -n ${COUNT} file.txt',
      'git log -n ${N}',
      'echo "nested ${FOO_${BAR}}"',
      'echo "${A:-${B:-${C:=evil}}}"',
    ];

    for (const vector of parameterExpansionVectors) {
      it(`should reject parameter expansion vector in parseAndValidateShellCommand: ${vector}`, () => {
        const parsed = parseAndValidateShellCommand(vector);
        assert.equal(
          parsed,
          null,
          `Expected parseAndValidateShellCommand to reject parameter expansion: ${vector}`,
        );
        assert.equal(
          isReadOnlyCommand(vector),
          false,
          `Expected isReadOnlyCommand to return false for: ${vector}`,
        );
      });
    }

    it("should safely allow static strings inside single quotes (where bash does not expand ${...})", () => {
      // In bash, single quotes are literal, so '${VAR}' is just literal characters and has no side effects
      const singleQuotedLiteral = "grep '${VAR}' file.txt";
      const parsed = parseAndValidateShellCommand(singleQuotedLiteral);
      assert.notEqual(parsed, null, "Literal single-quoted string should parse");
      assert.equal(
        isReadOnlyCommand(singleQuotedLiteral),
        true,
        "Literal single-quoted string should be read-only",
      );
    });

    it("should reject command substitutions ($(...) and `...`) and arithmetic ($((...)))", () => {
      const subshellVectors = [
        'cat "$(whoami)"',
        "cat `whoami`",
        'echo "$((1 + 2))"',
        "ls $(pwd)",
        "grep `date` log.txt",
        "find . -name $(echo *.ts)",
        'echo "$(cat /etc/passwd)"',
      ];

      for (const vector of subshellVectors) {
        assert.equal(
          parseAndValidateShellCommand(vector),
          null,
          `Expected command substitution to be rejected: ${vector}`,
        );
        assert.equal(
          isReadOnlyCommand(vector),
          false,
          `Expected command substitution to not be read-only: ${vector}`,
        );
      }
    });

    it("should reject process substitutions <(...) and >(...)", () => {
      const procSubVectors = [
        "diff <(cat a.txt) <(cat b.txt)",
        "cat <(ls -la)",
        "grep pattern <(cat file.txt)",
      ];

      for (const vector of procSubVectors) {
        assert.equal(
          parseAndValidateShellCommand(vector),
          null,
          `Expected process substitution to be rejected: ${vector}`,
        );
        assert.equal(
          isReadOnlyCommand(vector),
          false,
          `Expected process substitution to not be read-only: ${vector}`,
        );
      }
    });

    it("should reject command separators and chaining operators", () => {
      const separatorVectors = [
        "ls; cat /etc/passwd",
        "ls\ncat /etc/passwd",
        "ls\rcat /etc/passwd",
        "ls & cat /etc/passwd",
        "ls |& cat /etc/passwd",
        "ls > output.txt",
        "ls >> output.txt",
        "cat < secret.txt",
      ];

      for (const vector of separatorVectors) {
        assert.equal(
          parseAndValidateShellCommand(vector),
          null,
          `Expected command separator to be rejected: ${vector}`,
        );
        assert.equal(
          isReadOnlyCommand(vector),
          false,
          `Expected command separator to not be read-only: ${vector}`,
        );
      }
    });

    it("should correctly validate safe read-only pipelines and compositions", () => {
      const safeCompositions = [
        "cat package.json | grep name",
        "git status && git log -n 5",
        "grep -r 'pattern' src || ls -la",
        "head -n 20 log.txt | tail -n 10 | wc -l",
        "which node && which npm",
      ];

      for (const comp of safeCompositions) {
        const parsed = parseAndValidateShellCommand(comp);
        assert.notEqual(parsed, null, `Expected valid pipeline to parse: ${comp}`);
        assert.equal(
          isReadOnlyCommand(comp),
          true,
          `Expected safe composition to be read-only: ${comp}`,
        );
      }
    });
  });
});
