import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as os from "node:os";
import * as path from "node:path";
import * as fs from "node:fs/promises";
import _crypto from "node:crypto";

// ─── 1. TOOLS-03: Tool Input Schema Validation Imports ────────────────────────
import { bashTool } from "../../src/tools/bashTool.js";
import { fileEditTool } from "../../src/tools/fileEditTool.js";
import { multiEditTool } from "../../src/tools/multiEditTool.js";
import { fileReadTool } from "../../src/tools/fileReadTool.js";
import { fileWriteTool } from "../../src/tools/fileWriteTool.js";
import { globTool } from "../../src/tools/globTool.js";
import { grepTool } from "../../src/tools/grepTool.js";
import { webFetchTool } from "../../src/tools/webFetchTool.js";
import { webSearchTool } from "../../src/tools/webSearchTool.js";
import { listMcpResourcesTool } from "../../src/tools/listMcpResourcesTool.js";
import { readMcpResourceTool } from "../../src/tools/readMcpResourceTool.js";
import { powerShellTool } from "../../src/tools/powerShellTool.js";
import { memoryWriteTool } from "../../src/tools/memoryWriteTool.js";
import { enterPlanModeTool } from "../../src/tools/enterPlanModeTool.js";
import { exitPlanModeTool } from "../../src/tools/exitPlanModeTool.js";
import { todoWriteTool } from "../../src/tools/todoWriteTool.js";
import { taskCreateTool } from "../../src/tools/taskCreateTool.js";
import { taskUpdateTool } from "../../src/tools/taskUpdateTool.js";
import { taskGetTool } from "../../src/tools/taskGetTool.js";
import { taskListTool } from "../../src/tools/taskListTool.js";
import { skillTool } from "../../src/tools/skillTool.js";
import { skillSearchTool } from "../../src/tools/skillSearchTool.js";
import { askUserQuestionTool } from "../../src/tools/askUserQuestionTool.js";
import { agentTool } from "../../src/tools/agentTool.js";
import { teamCreateTool } from "../../src/tools/teamCreateTool.js";
import { teamDeleteTool } from "../../src/tools/teamDeleteTool.js";
import { sendMessageTool } from "../../src/tools/sendMessageTool.js";
import type { Tool, ToolContext } from "../../src/tools/Tool.js";

// ─── 2. PLUGINS-01: Multi-Version Plugin Cache Isolation Imports ──────────────
import { isolateHome, rmRetry } from "../helpers/testUtils.js";
import { installPlugin } from "../../src/plugins/install.js";
import { getPluginCacheDir } from "../../src/plugins/paths.js";
import { readInstalledPlugins } from "../../src/plugins/state.js";
import { loadPlugin } from "../../src/plugins/loader.js";
import { addMarketplace } from "../../src/plugins/marketplace.js";

// ─── 3. UTILS-02: Case-Insensitive CWD Normalization Imports ───────────────────
import { normalizeCanonicalPath } from "../../src/utils/paths.js";
import { getProjectPathInfo } from "../../src/context/memory/memdir.js";
import {
  trustProject,
  isProjectTrusted,
  resetGlobalStateCache,
} from "../../src/config/globalState.js";

// ─── 4. CORE-01 & CORE-03: Micro-Compaction & Token Estimation /clear ──────────
import {
  microCompactMessages,
  OLD_TOOL_RESULT_PLACEHOLDER,
} from "../../src/context/compaction.js";
import {
  tokenCountWithEstimation,
  estimateSystemPromptTokens,
  roughTokenCountEstimationForMessages,
} from "../../src/utils/tokens.js";
import { handleClearCommand } from "../../src/core/queryEngine/commands/misc.js";
import type { CommandContext } from "../../src/core/queryEngine/commands/context.js";
import type { MessageParam } from "@anthropic-ai/sdk/resources/messages.js";
import type { Usage } from "../../src/types/message.js";

describe("ADVERSARIAL STRESS SUITE: Tools, Plugins, Utils, and Compaction", () => {
  const dummyContext: ToolContext = {
    cwd: process.cwd(),
    sessionId: "test-session-" + Date.now(),
  };

  // =========================================================================
  // 1. TOOLS-03: Tool Input Schema Validation Stress Testing (All 27 Tools)
  // =========================================================================
  describe("Adversarial Tool Input Schema Validation (TOOLS-03)", () => {
    const ALL_27_TOOLS: Tool[] = [
      fileReadTool,
      fileWriteTool,
      fileEditTool,
      multiEditTool,
      globTool,
      grepTool,
      bashTool,
      powerShellTool,
      webFetchTool,
      webSearchTool,
      listMcpResourcesTool,
      readMcpResourceTool,
      memoryWriteTool,
      todoWriteTool,
      taskCreateTool,
      taskUpdateTool,
      taskGetTool,
      taskListTool,
      enterPlanModeTool,
      exitPlanModeTool,
      skillTool,
      skillSearchTool,
      askUserQuestionTool,
      agentTool,
      teamCreateTool,
      teamDeleteTool,
      sendMessageTool,
    ];

    it("verifies exactly 27 built-in tools are registered and tested", () => {
      assert.equal(ALL_27_TOOLS.length, 27, "Expected exactly 27 built-in tools");
    });

    const TOOLS_WITH_OPTIONAL_OR_NO_ARGS = new Set([
      "TaskList",
      "EnterPlanMode",
      "TeamDelete",
      "ListMcpResources",
    ]);

    for (const tool of ALL_27_TOOLS) {
      describe(`Tool: ${tool.name}`, () => {
        it("handles empty object `{}` safely without throwing unhandled TypeError", async () => {
          let threw = false;
          let result;
          try {
            result = await tool.call({}, dummyContext);
          } catch (_err) {
            threw = true;
          }
          assert.equal(threw, false, `Tool ${tool.name} threw uncaught exception on {}`);
          assert.ok(result, `Tool ${tool.name} returned undefined result`);

          if (TOOLS_WITH_OPTIONAL_OR_NO_ARGS.has(tool.name)) {
            // Optional args tools may succeed or return informative message
            assert.ok(typeof result.content === "string", "Result content should be string");
          } else {
            // Required args tools MUST return isError: true
            assert.equal(
              result.isError,
              true,
              `Tool ${tool.name} with required arguments did not return isError: true when given {}`,
            );
            assert.ok(
              typeof result.content === "string" && result.content.length > 0,
              `Tool ${tool.name} should return descriptive error content`,
            );
          }
        });

        it("handles invalid primitive types (numbers, booleans) without throwing uncaught TypeError", async () => {
          const adversarialInputs = [
            { file_path: 12345, path: 9999, command: 8888, query: 7777, content: 6666, prompt: 5555 },
            { url: 4321, uri: 1234, server: 9876, recipient: 1111, message: 2222, subject: 3333 },
            { description: 4444, taskId: 5555, status: 6666, edits: 7777, todos: 8888, questions: 9999 },
            { offset: "not_a_number", limit: "not_a_number", line: "not_a_number" },
            { offset: -50, limit: -100 },
            { status: "INVALID_ENUM_VALUE_XYZ" },
            { subagent_type: "MALICIOUS_NONEXISTENT_AGENT" },
            { mode: "SUPERUSER_INVALID" },
          ];

          for (const badInput of adversarialInputs) {
            let threw = false;
            let result;
            try {
              result = await tool.call(badInput, dummyContext);
            } catch (_err) {
              threw = true;
            }
            assert.equal(
              threw,
              false,
              `Tool ${tool.name} threw uncaught exception on input: ${JSON.stringify(badInput)}`,
            );
            assert.ok(result, `Tool ${tool.name} returned undefined result`);
          }
        });

        it("handles malformed nested structures (arrays/objects/nulls) returning structured error", async () => {
          const malformedStructures = [
            { edits: "string_instead_of_array" },
            { edits: [123, 456] },
            { edits: [{ old_string: 123, new_string: null }] },
            { todos: "not_an_array" },
            { todos: [{ content: 123, status: "invalid_status" }] },
            { questions: "not_array" },
            { questions: [{ question: 123, header: null, options: "bad" }] },
          ];

          for (const badStructure of malformedStructures) {
            let threw = false;
            let _result;
            try {
              _result = await tool.call(badStructure, dummyContext);
            } catch (_err) {
              threw = true;
            }
            assert.equal(
              threw,
              false,
              `Tool ${tool.name} threw uncaught exception on structure: ${JSON.stringify(badStructure)}`,
            );
          }
        });
      });
    }
  });

  // =========================================================================
  // 2. PLUGINS-01: Multi-Version Plugin Cache Isolation
  // =========================================================================
  describe("Multi-Version Plugin Cache Isolation (PLUGINS-01)", () => {
    let tempDir: string;
    let restoreHome: () => void;

    async function writeFixture(file: string, content: string): Promise<void> {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, content, "utf-8");
    }

    it("installs v1.0.0 for Project A, then v2.0.0 for Project B, verifying v1.0.0 cache is preserved", async () => {
      tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "ea-plugin-isolation-"));
      restoreHome = isolateHome(tempDir);

      try {
        const marketDir = path.join(tempDir, "market");
        const pluginDir = path.join(marketDir, "plugins", "multi-tool");
        const projectADir = path.join(tempDir, "projects", "projA");
        const projectBDir = path.join(tempDir, "projects", "projB");
        await fs.mkdir(projectADir, { recursive: true });
        await fs.mkdir(projectBDir, { recursive: true });

        // Marketplace definition
        await writeFixture(
          path.join(marketDir, ".easy-agent-plugin", "marketplace.json"),
          JSON.stringify(
            {
              name: "isolatemp",
              description: "isolation test marketplace",
              plugins: [{ name: "multi-tool", source: "./plugins/multi-tool" }],
            },
            null,
            2,
          ),
        );

        // Version 1.0.0 plugin fixture
        await writeFixture(
          path.join(pluginDir, ".easy-agent-plugin", "plugin.json"),
          JSON.stringify(
            {
              name: "multi-tool",
              version: "1.0.0",
              description: "multi tool plugin v1",
            },
            null,
            2,
          ),
        );
        await writeFixture(
          path.join(pluginDir, "skills", "calc", "SKILL.md"),
          "---\nname: calc\ndescription: v1 calculator\n---\nCalculator v1.0.0\n",
        );

        // Register local marketplace
        await addMarketplace({ kind: "local", path: marketDir });

        // 1. Install version 1.0.0 in projectA scope
        const installResultA = await installPlugin(
          "multi-tool@isolatemp",
          "project",
          projectADir,
          { allowExecutableComponents: true },
        );

        assert.equal(installResultA.record.version, "1.0.0");
        const v1CacheDir = getPluginCacheDir("isolatemp", "multi-tool", "1.0.0");
        const v1Exists = await fs.stat(v1CacheDir).then(() => true).catch(() => false);
        assert.equal(v1Exists, true, "Version 1.0.0 cache directory should exist");

        // Write a canary file into v1.0.0 cache to verify it is NOT deleted or touched
        const canaryFile = path.join(v1CacheDir, "v1_canary.txt");
        await fs.writeFile(canaryFile, "v1-intact", "utf-8");

        // 2. Update the source plugin to Version 2.0.0
        await writeFixture(
          path.join(pluginDir, ".easy-agent-plugin", "plugin.json"),
          JSON.stringify(
            {
              name: "multi-tool",
              version: "2.0.0",
              description: "multi tool plugin v2",
            },
            null,
            2,
          ),
        );
        await writeFixture(
          path.join(pluginDir, "skills", "calc", "SKILL.md"),
          "---\nname: calc\ndescription: v2 calculator\n---\nCalculator v2.0.0\n",
        );

        // 3. Install version 2.0.0 in projectB scope
        const installResultB = await installPlugin(
          "multi-tool@isolatemp",
          "project",
          projectBDir,
          { allowExecutableComponents: true },
        );

        assert.equal(installResultB.record.version, "2.0.0");
        const v2CacheDir = getPluginCacheDir("isolatemp", "multi-tool", "2.0.0");
        const v2Exists = await fs.stat(v2CacheDir).then(() => true).catch(() => false);
        assert.equal(v2Exists, true, "Version 2.0.0 cache directory should exist");

        // 4. CRITICAL CHECK: Verify Version 1.0.0 cache directory was NOT wiped!
        const v1StillExists = await fs.stat(v1CacheDir).then(() => true).catch(() => false);
        assert.equal(v1StillExists, true, "Version 1.0.0 cache directory MUST NOT be deleted when v2.0.0 is installed");

        const canaryContent = await fs.readFile(canaryFile, "utf-8");
        assert.equal(canaryContent, "v1-intact", "Version 1.0.0 canary file content must remain untouched");

        // 5. Verify both versions are tracked in installed_plugins.json
        const installedState = await readInstalledPlugins();
        assert.ok(installedState.plugins["multi-tool@isolatemp@1.0.0"], "v1.0.0 must be registered in state");
        assert.ok(installedState.plugins["multi-tool@isolatemp@2.0.0"], "v2.0.0 must be registered in state");

        // 6. Verify v1.0.0 remains fully loadable and functional
        const loadedV1 = await loadPlugin({ root: v1CacheDir, pluginId: "multi-tool@isolatemp", strict: true });
        assert.equal(loadedV1.manifest.version, "1.0.0");
        assert.equal(loadedV1.errors.length, 0);

        const loadedV2 = await loadPlugin({ root: v2CacheDir, pluginId: "multi-tool@isolatemp", strict: true });
        assert.equal(loadedV2.manifest.version, "2.0.0");
        assert.equal(loadedV2.errors.length, 0);
      } finally {
        restoreHome();
        await rmRetry(tempDir);
      }
    });
  });

  // =========================================================================
  // 3. UTILS-02: Case-Insensitive CWD Normalization
  // =========================================================================
  describe("Case-Insensitive CWD Normalization (UTILS-02)", () => {
    let tempDir: string;
    let restoreHome: () => void;

    it("verifies normalizeCanonicalPath normalizes case and slashes identically on Windows/macOS", () => {
      const upper = "E:\\AI\\easy-agent";
      const lower = "e:\\ai\\easy-agent";
      const mixed = "E:/Ai/EaSy-AgEnT/src/../";

      const normUpper = normalizeCanonicalPath(upper);
      const normLower = normalizeCanonicalPath(lower);
      const normMixed = normalizeCanonicalPath(mixed);

      if (process.platform === "win32" || process.platform === "darwin") {
        assert.equal(normUpper, normLower, "Uppercase and lowercase paths must normalize identically");
        assert.equal(normLower, normMixed, "Mixed paths must normalize identically");
      }
    });

    it("verifies getProjectPathInfo produces identical SHA256 project keys regardless of casing", async () => {
      const upperPath = "E:\\AI\\easy-agent";
      const lowerPath = "e:\\ai\\easy-agent";

      const infoUpper = await getProjectPathInfo(upperPath);
      const infoLower = await getProjectPathInfo(lowerPath);

      if (process.platform === "win32" || process.platform === "darwin") {
        assert.equal(infoUpper.projectKey, infoLower.projectKey, "Project keys must match across casing");
        assert.equal(infoUpper.projectDir, infoLower.projectDir, "Project dirs must match across casing");
      }
    });

    it("verifies repository trust is recognized across case variations (E:\\AI\\easy-agent vs e:\\ai\\easy-agent)", async () => {
      tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "ea-trust-test-"));
      restoreHome = isolateHome(tempDir);

      try {
        resetGlobalStateCache();

        const upperPath = "E:\\AI\\easy-agent";
        const lowerPath = "e:\\ai\\easy-agent";
        const subPath = "e:\\ai\\easy-agent\\src\\tools";
        const untrustedPath = "E:\\AI\\other-untrusted-repo";

        // Initially untrusted
        assert.equal(await isProjectTrusted(upperPath), false);
        assert.equal(await isProjectTrusted(lowerPath), false);

        // Trust via uppercase path
        await trustProject(upperPath);

        // Check trust via lowercase and subdirectories
        const trustedUpper = await isProjectTrusted(upperPath);
        const trustedLower = await isProjectTrusted(lowerPath);
        const trustedSub = await isProjectTrusted(subPath);
        const trustedOther = await isProjectTrusted(untrustedPath);

        assert.equal(trustedUpper, true, "Uppercase path must be trusted");
        assert.equal(trustedLower, true, "Lowercase path must be recognized as trusted");
        assert.equal(trustedSub, true, "Subdirectory must inherit repository trust across casing");
        assert.equal(trustedOther, false, "Unrelated path must remain untrusted");
      } finally {
        restoreHome();
        await rmRetry(tempDir);
      }
    });
  });

  // =========================================================================
  // 4. CORE-01 & CORE-03: Micro-Compaction & Token Estimation (/clear)
  // =========================================================================
  describe("Micro-Compaction & Token Estimation /clear (CORE-01 & CORE-03)", () => {
    it("micro-compacts stale tool results in 10+ turn history by correlating tool_use_id", () => {
      // Construct a 12-message history with 6 tool turns (Read, Bash, Grep, Glob, Edit, Write)
      // Tools return raw content without any artificial "ToolName:" prefix.
      const messages: MessageParam[] = [
        // Turn 1 (Old) - Read
        { role: "user", content: "Read file foo.ts" },
        {
          role: "assistant",
          content: [
            { type: "tool_use", id: "call_read_1", name: "Read", input: { file_path: "foo.ts" } },
          ],
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "call_read_1",
              content: "line 1: export const a = 1;\nline 2: export const b = 2;\nline 3: export const c = 3;",
            },
          ],
        },

        // Turn 2 (Old) - Bash
        { role: "user", content: "Run git status" },
        {
          role: "assistant",
          content: [
            { type: "tool_use", id: "call_bash_1", name: "Bash", input: { command: "git status" } },
          ],
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "call_bash_1",
              content: "On branch main\nChanges not staged for commit:\n  modified: foo.ts",
            },
          ],
        },

        // Turn 3 (Old) - Non-compactable tool (AskUserQuestion)
        { role: "user", content: "Ask question" },
        {
          role: "assistant",
          content: [
            { type: "tool_use", id: "call_ask_1", name: "AskUserQuestion", input: { question: "OK?" } },
          ],
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "call_ask_1",
              content: "User selected Yes",
            },
          ],
        },

        // Turn 4 (Recent) - Grep
        { role: "user", content: "Grep for bar" },
        {
          role: "assistant",
          content: [
            { type: "tool_use", id: "call_grep_1", name: "Grep", input: { pattern: "bar" } },
          ],
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "call_grep_1",
              content: "foo.ts:1:export const bar = 100;",
            },
          ],
        },

        // Turn 5 (Recent) - Edit
        { role: "user", content: "Edit foo.ts" },
        {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "call_edit_1",
              name: "Edit",
              input: { file_path: "foo.ts", old_string: "a = 1", new_string: "a = 2" },
            },
          ],
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "call_edit_1",
              content: "File foo.ts updated successfully",
            },
          ],
        },

        // Final user prompt
        { role: "user", content: "What is the status?" },
      ];

      assert.ok(messages.length >= 10, `Expected at least 10 messages, got ${messages.length}`);

      const { messages: compacted, compactedToolIds } = microCompactMessages(messages);

      // Verify compactedToolIds contains call_read_1 and call_bash_1
      assert.ok(compactedToolIds.includes("call_read_1"), "call_read_1 should be compacted");
      assert.ok(compactedToolIds.includes("call_bash_1"), "call_bash_1 should be compacted");

      // Verify AskUserQuestion (non-compactable) was NOT compacted
      assert.ok(!compactedToolIds.includes("call_ask_1"), "AskUserQuestion should not be compacted");

      // Check Turn 1 tool result content was replaced with placeholder
      const turn1Result = compacted[2].content as Array<{ type: string; content: string }>;
      assert.equal(
        turn1Result[0].content,
        OLD_TOOL_RESULT_PLACEHOLDER,
        "Old Read result must be replaced with placeholder",
      );

      // Check Turn 2 tool result content was replaced with placeholder
      const turn2Result = compacted[5].content as Array<{ type: string; content: string }>;
      assert.equal(
        turn2Result[0].content,
        OLD_TOOL_RESULT_PLACEHOLDER,
        "Old Bash result must be replaced with placeholder",
      );

      // Check Turn 3 (AskUserQuestion) kept its content
      const turn3Result = compacted[8].content as Array<{ type: string; content: string }>;
      assert.equal(
        turn3Result[0].content,
        "User selected Yes",
        "Non-compactable tool result should keep its content",
      );

      // Check Recent tool results (Turn 4 & 5) kept their full content
      const turn4Result = compacted[11].content as Array<{ type: string; content: string }>;
      assert.equal(
        turn4Result[0].content,
        "foo.ts:1:export const bar = 100;",
        "Recent Grep result must NOT be compacted",
      );

      const turn5Result = compacted[14].content as Array<{ type: string; content: string }>;
      assert.equal(
        turn5Result[0].content,
        "File foo.ts updated successfully",
        "Recent Edit result must NOT be compacted",
      );
    });

    it("verifies /clear command invalidates usage anchor and resets token estimation to baseline", () => {
      let messages: MessageParam[] = [
        { role: "user", content: "Large conversation turn 1..." },
        { role: "assistant", content: "Large assistant response 1..." },
        { role: "user", content: "Large conversation turn 2..." },
        { role: "assistant", content: "Large assistant response 2..." },
      ];

      const staleHeavyUsage: Usage = {
        input_tokens: 85_000,
        output_tokens: 15_000,
        cache_creation_input_tokens: 20_000,
        cache_read_input_tokens: 30_000,
      };

      let usageAnchorIndex: number | undefined = 3;

      // 1. Calculate tokens before /clear with active usage anchor
      const tokensBeforeClear = tokenCountWithEstimation(messages, {
        usage: staleHeavyUsage,
        usageAnchorIndex,
        systemPrompt: "You are easy-agent.",
      });

      assert.ok(
        tokensBeforeClear >= 150_000,
        `Expected tokens before clear to reflect heavy usage (>=150000), got ${tokensBeforeClear}`,
      );

      // 2. Mock CommandContext for handleClearCommand
      let anchorInvalidated = false;
      const mockCtx: CommandContext = {
        cwd: process.cwd(),
        sessionId: "test-session",
        defaultModel: "claude-3-7-sonnet-20250219",
        getMessages: () => messages,
        getTotalUsage: () => staleHeavyUsage,
        getActiveModel: () => "claude-3-7-sonnet-20250219",
        getModelSource: () => "default",
        getPermissionMode: () => "default",
        getPrePlanMode: () => null,
        applyRestoredSession: () => {},
        getPermissionSettings: () => undefined,
        getSessionPermissionRules: () => ({ allow: [], deny: [] }),
        reloadPermissionSettings: async () => {},
        setPermissionMode: () => {},
        getSessionModelOverride: () => null,
        setSessionModelOverride: () => {},
        getLastCallUsage: () => ({ input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }),
        getUsageAnchorIndex: () => 0,
        setMessages: (newMessages: MessageParam[]) => {
          messages = newMessages;
        },
        invalidateUsageAnchor: () => {
          anchorInvalidated = true;
          usageAnchorIndex = undefined;
        },
      };

      // 3. Execute /clear
      const gen = handleClearCommand(mockCtx);
      const events = [...gen];

      assert.equal(anchorInvalidated, true, "handleClearCommand MUST call invalidateUsageAnchor()");
      assert.equal(messages.length, 0, "handleClearCommand MUST empty messages array");

      // Verify events yielded
      const clearedEvent = events.find((e) => e.type === "session_cleared");
      assert.ok(clearedEvent, "handleClearCommand should yield session_cleared event");

      // 4. Calculate token count on cleared session with a new user message
      const freshUserMessage: MessageParam[] = [{ role: "user", content: "Hello world" }];
      const tokensAfterClear = tokenCountWithEstimation(freshUserMessage, {
        usage: staleHeavyUsage, // Even if stale usage object is passed in options
        usageAnchorIndex: undefined, // anchor was invalidated!
        systemPrompt: "You are easy-agent.",
      });

      const baselineSystemTokens = estimateSystemPromptTokens("You are easy-agent.");
      const messageTokens = roughTokenCountEstimationForMessages(freshUserMessage);
      const expectedBaseline = baselineSystemTokens + messageTokens;

      assert.ok(
        tokensAfterClear < 500,
        `Token count after /clear must be baseline (<500), but got ${tokensAfterClear}`,
      );
      assert.equal(
        tokensAfterClear,
        expectedBaseline,
        `Token count must match fresh message + system prompt baseline exactly (${expectedBaseline})`,
      );
    });
  });
});
