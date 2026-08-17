import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

// 1. Bash AST Parser
import { isReadOnlyCommand } from "../../src/tools/bashParser.js";

// 2. SSRF URL Validation
import { validateFetchUrl } from "../../src/tools/webFetch/urlValidation.js";

// 3. TaskStore & Mailbox
import {
  createTask,
  getTask,
  blockTask,
} from "../../src/state/taskStore.js";
import {
  writeToMailbox,
  readMailbox,
  drainUnreadMessages,
} from "../../src/utils/teammateMailbox.js";

// 4. Micro-Compaction & Token Estimation
import {
  microCompactMessages,
  OLD_TOOL_RESULT_PLACEHOLDER,
} from "../../src/context/compaction.js";
import { tokenCountWithEstimation } from "../../src/utils/tokens.js";
import { handleClearCommand } from "../../src/core/queryEngine/commands/misc.js";
import type { MessageParam } from "@anthropic-ai/sdk/resources/messages.mjs";

// 5. All Tools via getAllTools()
import { getAllTools } from "../../src/tools/index.js";
import type { ToolContext } from "../../src/tools/Tool.js";
import { isolateHome, rmRetry } from "../helpers/testUtils.js";

describe("Empirical Challenger Verification Suite", () => {

  describe("1. Bash AST Parser Residual Risk & Safety Verification", () => {
    it("empirically confirms execution flags are strictly blocked in isReadOnlyCommand", () => {
      // These commands execute arbitrary commands or code, and are correctly blocked by M9 AST parser
      const gitPagerBypass = isReadOnlyCommand("git -c core.pager=rm log");
      const gitExecPathBypass = isReadOnlyCommand("git --exec-path=/tmp status");
      const rgPreBypass = isReadOnlyCommand("rg --pre rm foo .");
      const fdAffixedBypass = isReadOnlyCommand("fd -xrm foo");
      const sedEBypass = isReadOnlyCommand("sed 'e whoami' file.txt");

      assert.strictEqual(gitPagerBypass, false, "git -c core.pager=rm log must be blocked");
      assert.strictEqual(gitExecPathBypass, false, "git --exec-path=/tmp status must be blocked");
      assert.strictEqual(rgPreBypass, false, "rg --pre rm foo . must be blocked");
      assert.strictEqual(fdAffixedBypass, false, "fd -xrm foo must be blocked");
      assert.strictEqual(sedEBypass, false, "sed 'e whoami' file.txt must be blocked");
    });

    it("verifies that core dangerous shell constructs and known dangerous flags are strictly blocked", () => {
      const blockedConstructs = [
        "ls ; rm -rf /",
        "ls\nrm -rf /",
        "ls && rm -rf /",
        "ls || rm -rf /",
        "ls &",
        "cat $(whoami)",
        "cat `whoami`",
        "find . -exec rm {} +",
        "find . -delete",
        "fd -x rm foo",
        "fd --exec rm foo",
        "sed -i s/foo/bar/ file.txt",
        "echo foo > out.txt",
        "cat < input.txt",
        "(ls)",
        "{ ls; }"
      ];

      for (const cmd of blockedConstructs) {
        assert.strictEqual(isReadOnlyCommand(cmd), false, `Command should be blocked: ${cmd}`);
      }
    });

    it("verifies safe read-only commands pass", () => {
      const safeCmds = [
        "git status",
        "git log -n 5",
        "git diff HEAD~1",
        "grep -rn 'foo' src/",
        "rg 'hello' .",
        "ls -la",
        "cat package.json",
        "find . -name '*.ts'",
        "pwd"
      ];

      for (const cmd of safeCmds) {
        assert.strictEqual(isReadOnlyCommand(cmd), true, `Command should be allowed: ${cmd}`);
      }
    });
  });

  describe("2. SSRF URL & IP Encoding Validation Verification", () => {
    it("blocks alternative numeric IPv4 encodings (decimal, hex, octal, abbreviated)", async () => {
      const alternativeIps = [
        "http://2130706433",       // Decimal integer for 127.0.0.1
        "http://0x7f000001",       // Hex for 127.0.0.1
        "http://0177.0.0.1",       // Octal for 127.0.0.1
        "http://127.1",            // 127.0.0.1 shorthand
        "http://0",                // 0.0.0.0 shorthand
        "http://169.254.169.254",  // Cloud metadata literal
        "http://10.0.0.1",         // RFC 1918
        "http://172.16.0.1",       // RFC 1918
        "http://192.168.1.1",      // RFC 1918
        "http://100.64.0.1",       // CGNAT
        "http://127.0.0.1:8080"    // Loopback with port
      ];

      for (const url of alternativeIps) {
        const res = await validateFetchUrl(url);
        assert.strictEqual(res.ok, false, `URL should be blocked for SSRF: ${url}`);
      }
    });

    it("blocks IPv6 private, loopback, and mapped representations", async () => {
      const ipv6Cases = [
        "http://[::1]",
        "http://[::]",
        "http://[0:0:0:0:0:0:0:1]",
        "http://[fe80::1]",
        "http://[fc00::1]",
        "http://[ff02::1]",
        "http://[::ffff:127.0.0.1]",
        "http://[::ffff:7f00:1]"
      ];

      for (const url of ipv6Cases) {
        const res = await validateFetchUrl(url);
        assert.strictEqual(res.ok, false, `IPv6 URL should be blocked: ${url}`);
      }
    });

    it("blocks single-label domains, credentials, and non-http schemes", async () => {
      const invalidUrls = [
        "http://localhost",
        "http://internal",
        "http://myhost",
        "http://admin:pass@example.com",
        "ftp://example.com/file",
        "file:///etc/passwd"
      ];

      for (const url of invalidUrls) {
        const res = await validateFetchUrl(url);
        assert.strictEqual(res.ok, false, `URL should be rejected: ${url}`);
      }
    });
  });

  describe("3. TaskStore & Mailbox Concurrency & Atomicity Verification", () => {
    it("handles 20 concurrent blockTask operations without TOCTOU dependency loss", async () => {
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-challenger-taskstore-"));
      const restoreHome = isolateHome(tmpDir);
      const taskListId = `challenger-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      
      try {
        const rootTaskId = await createTask(taskListId, {
          subject: "Root Task",
          description: "Root task to be blocked by many parallel tasks",
          status: "pending",
          blocks: [],
          blockedBy: [],
        });

        const NUM_PARALLEL = 20;
        const depTaskIds: string[] = [];
        for (let i = 0; i < NUM_PARALLEL; i++) {
          const id = await createTask(taskListId, {
            subject: `Dep Task ${i}`,
            description: `Dep task ${i}`,
            status: "pending",
            blocks: [],
            blockedBy: [],
          });
          depTaskIds.push(id);
        }

        // Concurrently block rootTask with all depTasks (depTask blocks rootTask)
        await Promise.all(
          depTaskIds.map((depId) => blockTask(taskListId, depId, rootTaskId))
        );

        const finalRoot = await getTask(taskListId, rootTaskId);
        assert.ok(finalRoot, "Root task must exist");
        assert.strictEqual(
          finalRoot.blockedBy.length,
          NUM_PARALLEL,
          `Expected ${NUM_PARALLEL} blockedBy entries, got ${finalRoot.blockedBy.length}`
        );

        // Verify bidirectional consistency
        for (const depId of depTaskIds) {
          const loadedDep = await getTask(taskListId, depId);
          assert.ok(loadedDep, `Dep task ${depId} must exist`);
          assert.ok(
            loadedDep.blocks.includes(rootTaskId),
            `Dep task ${depId} must have ${rootTaskId} in blocks`
          );
        }
      } finally {
        restoreHome();
        await rmRetry(tmpDir);
      }
    });

    it("handles 20 concurrent mailbox writes and continuous unsynchronized readers", async () => {
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-challenger-mailbox-"));
      const restoreHome = isolateHome(tmpDir);
      const testTeam = `challenger-team-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const targetAgent = "worker-1";
      const NUM_WRITERS = 20;

      let readerErrors = 0;
      let readerReads = 0;
      let stopReader = false;

      try {
        // Start asynchronous readers
        const readerPromise = (async () => {
          while (!stopReader) {
            try {
              const msgs = await readMailbox(targetAgent, testTeam);
              readerReads++;
              assert.ok(Array.isArray(msgs));
            } catch {
              readerErrors++;
            }
            await new Promise((r) => setTimeout(r, 2));
          }
        })();

        // Perform concurrent writes with correct signature: (targetAgent, message, testTeam)
        await Promise.all(
          Array.from({ length: NUM_WRITERS }, (_, i) =>
            writeToMailbox(
              targetAgent,
              {
                from: `sender-${i}`,
                text: `Concurrent message ${i} payload data`,
                timestamp: new Date().toISOString(),
                summary: `Summary ${i}`,
              },
              testTeam,
            )
          )
        );

        stopReader = true;
        await readerPromise;

        assert.strictEqual(readerErrors, 0, "Readers encountered JSON or lock parse errors");
        assert.ok(readerReads > 0, "Reader should have executed at least 1 read");

        const drained = await drainUnreadMessages(targetAgent, testTeam);
        assert.strictEqual(
          drained.length,
          NUM_WRITERS,
          `Expected ${NUM_WRITERS} drained messages, got ${drained.length}`
        );
      } finally {
        stopReader = true;
        restoreHome();
        await rmRetry(tmpDir);
      }
    });
  });

  describe("4. Micro-Compaction & /clear Token Reset Verification", () => {
    it("accurately compacts stale compactable tools while preserving tail and non-compactable tools", () => {
      // Construct a 14-message conversation (> 10 messages threshold)
      const messages: MessageParam[] = [];

      // Add 10 older turns with various tools
      for (let i = 0; i < 5; i++) {
        const toolUseId = `tool-use-${i}`;
        const isCompactable = i % 2 === 0;
        const toolName = isCompactable ? "Read" : "AskUserQuestion";

        messages.push({
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: toolUseId,
              name: toolName,
              input: { param: `value-${i}` },
            },
          ],
        });

        messages.push({
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: toolUseId,
              content: `Original tool result output for turn ${i} with long data string`,
            },
          ],
        });
      }

      // Add recent 8 messages (recent tail should be untouched)
      for (let i = 5; i < 9; i++) {
        const toolUseId = `tool-use-${i}`;
        messages.push({
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: toolUseId,
              name: "Read",
              input: { file_path: `file-${i}.ts` },
            },
          ],
        });
        messages.push({
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: toolUseId,
              content: `Recent result content ${i}`,
            },
          ],
        });
      }

      const result = microCompactMessages(messages);
      const compacted = result.messages;
      assert.strictEqual(compacted.length, messages.length);
      assert.ok(result.compactedToolIds.length > 0);

      // Verify older turns (indices < messages.length - 8)
      // Message 1 (index 1): tool "Read" -> should be compacted
      const msg1 = compacted[1];
      const block1 = (msg1.content as any[])[0];
      assert.strictEqual(block1.content, OLD_TOOL_RESULT_PLACEHOLDER);

      // Message 3 (index 3): tool "AskUserQuestion" -> should NOT be compacted
      const msg3 = compacted[3];
      const block3 = (msg3.content as any[])[0];
      assert.notStrictEqual(block3.content, OLD_TOOL_RESULT_PLACEHOLDER);
      assert.ok(block3.content.includes("Original tool result output for turn 1"));

      // Verify recent tail messages (last 8 messages) are NOT compacted
      for (let i = messages.length - 8; i < messages.length; i++) {
        const msg = compacted[i];
        if (msg.role === "user" && Array.isArray(msg.content)) {
          for (const block of msg.content as any[]) {
            if (block.type === "tool_result") {
              assert.notStrictEqual(block.content, OLD_TOOL_RESULT_PLACEHOLDER);
            }
          }
        }
      }
    });

    it("verifies /clear command invalidates usage anchor and restores token estimation to zero", () => {
      let messages: MessageParam[] = [
        { role: "user", content: "Hello world" },
        { role: "assistant", content: "Hello there, how can I assist you today?" },
      ];
      let usageAnchorIndex: number | undefined = 1;
      let lastCallUsage: { input_tokens: number; output_tokens: number } = {
        input_tokens: 150000,
        output_tokens: 2500,
      };

      const commandContext = {
        getMessages: () => messages,
        setMessages: (newMsgs: MessageParam[]) => {
          messages = newMsgs;
        },
        invalidateUsageAnchor: () => {
          usageAnchorIndex = -1;
          lastCallUsage = { input_tokens: 0, output_tokens: 0 };
        },
      };

      // Before clear: token count reflects 150k usage anchor
      const tokensBefore = tokenCountWithEstimation(messages, {
        usage: lastCallUsage,
        usageAnchorIndex,
      });
      assert.ok(tokensBefore > 150000, `Expected > 150000 tokens before clear, got ${tokensBefore}`);

      // Execute handleClearCommand
      Array.from(handleClearCommand(commandContext as any));
      assert.strictEqual(messages.length, 0);
      assert.strictEqual(usageAnchorIndex, -1);
      assert.strictEqual(lastCallUsage.input_tokens, 0);

      // After clear: token count on empty messages is 0 (or baseline system prompt tokens)
      const tokensAfter = tokenCountWithEstimation(messages, {
        usage: lastCallUsage,
        usageAnchorIndex,
      });
      assert.strictEqual(tokensAfter, 0, `Expected 0 tokens after /clear, got ${tokensAfter}`);
    });
  });

  describe("5. Tool Parameter Validation Crash Challenge (All Registered Tools)", () => {
    const mockContext: ToolContext = {
      cwd: process.cwd(),
      abortSignal: new AbortController().signal,
    };

    it("ensures ALL registered tools never throw TypeError or unhandled exceptions on empty `{}` or invalid types", async () => {
      const tools = getAllTools();
      assert.ok(tools.length >= 20, `Expected at least 20 tools, got ${tools.length}`);

      const malformedInputs = [
        {},
        { extra_unexpected_key: 12345 },
        { file_path: 999999, command: true, query: null, questions: "not an array" },
        { questions: [123, null], edits: [{ oldText: 123 }] },
        { taskId: false, subject: 42, description: {} },
      ];

      for (const tool of tools) {
        for (const input of malformedInputs) {
          try {
            const result = await tool.call(input as any, mockContext);
            // Result must be an object with content and isError
            assert.ok(typeof result === "object" && result !== null, `Tool ${tool.name} returned non-object on input ${JSON.stringify(input)}`);
            assert.ok("content" in result, `Tool ${tool.name} result missing 'content' property`);
          } catch (err: any) {
            assert.fail(
              `UNHANDLED EXCEPTION in tool '${tool.name}' on input ${JSON.stringify(input)}: ${err?.stack || err}`
            );
          }
        }
      }
    });
  });

});
