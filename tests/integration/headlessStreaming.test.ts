import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as path from "node:path";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import { registerAsyncAgent, completeAsyncAgent } from "../../src/state/asyncAgentStore.js";
import { appendTaskOutput } from "../../src/utils/taskOutput.js";
import { enqueuePendingNotification } from "../../src/state/notificationStore.js";
import { createPinnedLookup } from "../../src/tools/webFetch/fetcher.js";
import { validateFetchUrl } from "../../src/tools/webFetch/urlValidation.js";

describe("M9-C Integration: Headless Daemon, NDJSON Streaming & Security Hardening", () => {
  describe("Headless Stream-JSON NDJSON Event Stream", () => {
    it("emits valid NDJSON lines with system/init and result messages in headless mode", async () => {
      const cliPath = path.resolve(process.cwd(), "src/entrypoint/cli.ts");

      const child = spawn(
        process.execPath,
        [
          "--import",
          "tsx",
          cliPath,
          "-p",
          "help",
          "--output-format",
          "stream-json",
          "--wait-async",
        ],
        {
          cwd: process.cwd(),
          env: {
            ...process.env,
          },
          stdio: ["pipe", "pipe", "pipe"],
        },
      );

      child.stdin.end();

      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];

      child.stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
      child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));

      const exitCode = await new Promise<number>((resolve) => {
        child.on("close", (code) => resolve(code ?? 0));
      });

      assert.ok(typeof exitCode === "number");

      const stdout = Buffer.concat(stdoutChunks).toString("utf-8");
      const lines = stdout.split("\n").filter((l) => l.trim().length > 0);

      assert.ok(lines.length >= 2, `Expected at least 2 NDJSON lines, got ${lines.length}`);

      // Every line must be valid JSON
      const parsedLines = lines.map((l) => {
        try {
          return JSON.parse(l);
        } catch (_e) {
          assert.fail(`Invalid JSON in stream line: ${l}`);
        }
      });

      // Line 1 must be system/init
      const initMessage = parsedLines[0];
      assert.equal(initMessage.type, "system");
      assert.equal(initMessage.subtype, "init");
      assert.ok(initMessage.session_id);
      assert.ok(Array.isArray(initMessage.tools));

      // Last line must be result
      const resultMessage = parsedLines[parsedLines.length - 1];
      assert.equal(resultMessage.type, "result");
      assert.ok(resultMessage.session_id);
      assert.ok(typeof resultMessage.duration_ms === "number");
    });
  });

  describe("Subagent NDJSON Streaming & Task Notification Delivery", () => {
    it("formats and structures async subagent lifecycle events and notifications", async () => {
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-daemon-test-"));
      const outputFile = path.join(tmpDir, "agent_123.output");
      await fs.writeFile(outputFile, "", "utf8");

      const agent = registerAsyncAgent({
        agentId: "agent-test-daemon-1",
        agentType: "Explore",
        description: "Explore security configs",
        prompt: "Scan files",
        outputFile,
      });

      // Append subagent lifecycle records
      await appendTaskOutput(outputFile, {
        type: "tool_use",
        toolName: "Grep",
      });

      await appendTaskOutput(outputFile, {
        type: "tool_result",
        toolName: "Grep",
        isError: false,
        preview: "Found 3 matching files",
      });

      await appendTaskOutput(outputFile, {
        type: "text",
        text: "Found relevant security patterns in 3 files.",
      });

      await appendTaskOutput(outputFile, {
        type: "turn_usage",
        inputTokens: 200,
        outputTokens: 50,
        totalTokens: 250,
        turn: 1,
      });

      await appendTaskOutput(outputFile, {
        type: "completed",
        reason: "completed",
        finalText: "Exploration completed successfully.",
        durationMs: 1500,
        totalTokens: 250,
        toolUseCount: 1,
      });

      completeAsyncAgent(agent.agentId, {
        agentType: "Explore",
        finalText: "Exploration completed successfully.",
        totalDurationMs: 1500,
        totalTokens: 250,
        inputTokens: 200,
        outputTokens: 50,
        totalToolUseCount: 1,
        turnCount: 1,
        reason: "completed",
        messages: [],
      });

      enqueuePendingNotification({
        mode: "task-notification",
        text: `<task-notification><task_id>${agent.agentId}</task_id><status>completed</status></task-notification>`,
      });

      // Verify task output file contents
      const outputContent = await fs.readFile(outputFile, "utf-8");
      const lines = outputContent.split("\n").filter((l) => l.trim().length > 0);
      assert.equal(lines.length, 5);

      await fs.rm(tmpDir, { recursive: true, force: true });
    });
  });

  describe("DNS-Pinned Socket Connection & SSRF Protection", () => {
    it("validates and resolves addresses with pinnedIp and addresses metadata", async () => {
      const res = await validateFetchUrl("https://example.com/docs");
      assert.equal(res.ok, true);
      assert.equal(res.valid, true);
      assert.ok(res.pinnedIp);
      assert.ok(res.addresses && res.addresses.length > 0);
      assert.equal(res.hostname, "example.com");
    });

    it("pins custom lookup dispatcher to pre-resolved addresses without network lookup", () => {
      const addresses = [{ address: "93.184.216.34", family: 4 }];
      const lookup = createPinnedLookup(addresses);

      let called = false;
      lookup("attacker-controlled-rebinding.invalid", {}, (err, address, family) => {
        called = true;
        assert.equal(err, null);
        assert.equal(address, "93.184.216.34");
        assert.equal(family, 4);
      });
      assert.equal(called, true);
    });
  });
});
