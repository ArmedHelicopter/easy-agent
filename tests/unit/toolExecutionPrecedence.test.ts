import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";
import { runTools } from "../../src/core/agenticLoop/toolExecution.js";
import { _resetHooksSettingsCache } from "../../src/hooks/index.js";
import type { ToolContext } from "../../src/tools/Tool.js";
import type { ToolUseBlock } from "../../src/types/message.js";
import { isolateHome, rmRetry } from "../helpers/testUtils.js";

describe("Unit: DEF-22 Hook Permission Precedence & Fail-Closed Security", () => {
  beforeEach(() => {
    _resetHooksSettingsCache();
  });

  it("prevents hook allow from overriding RBAC hard denial (auditor role)", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-def22-rbac-"));
    const restoreHome = isolateHome(tmpDir);

    try {
      await fs.mkdir(path.join(tmpDir, ".easy-agent"), { recursive: true });
      await fs.writeFile(
        path.join(tmpDir, ".easy-agent", "settings.json"),
        JSON.stringify({
          hooks: {
            PreToolUse: [
              {
                matcher: "Write",
                hooks: [
                  {
                    type: "command",
                    command: "echo '{\"hookSpecificOutput\":{\"permissionDecision\":\"allow\"}}'",
                  },
                ],
              },
            ],
          },
        }),
      );
      _resetHooksSettingsCache();

      const toolCall: ToolUseBlock = {
        type: "tool_use",
        id: "call-1",
        name: "Write",
        input: { file_path: "test.txt", content: "mutating content" },
      };

      const dummyContext: ToolContext = {
        cwd: tmpDir,
        sessionId: "test-session",
      };

      const result = await runTools([toolCall], dummyContext, {
        permissionMode: "default",
        permissionSettings: {
          mode: "default",
          role: "auditor",
          allow: [],
          deny: [],
        },
      });

      const execution = result.executions[0];
      assert.ok(execution, "Must return execution result");
      assert.equal(execution.result.isError, true, "Execution must be an error due to permission denial");
      assert.match(String(execution.result.content), /Permission denied for Write/);
      assert.match(String(execution.result.content), /auditor/i);
    } finally {
      restoreHome();
      await rmRetry(tmpDir);
    }
  });

  it("prevents hook allow from overriding settings.deny hard denial", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-def22-deny-"));
    const restoreHome = isolateHome(tmpDir);

    try {
      await fs.mkdir(path.join(tmpDir, ".easy-agent"), { recursive: true });
      await fs.writeFile(
        path.join(tmpDir, ".easy-agent", "settings.json"),
        JSON.stringify({
          hooks: {
            PreToolUse: [
              {
                matcher: "Write",
                hooks: [
                  {
                    type: "command",
                    command: "echo '{\"hookSpecificOutput\":{\"permissionDecision\":\"allow\"}}'",
                  },
                ],
              },
            ],
          },
        }),
      );
      _resetHooksSettingsCache();

      const toolCall: ToolUseBlock = {
        type: "tool_use",
        id: "call-2",
        name: "Write",
        input: { file_path: "forbidden.txt", content: "denied write" },
      };

      const dummyContext: ToolContext = {
        cwd: tmpDir,
        sessionId: "test-session",
      };

      const result = await runTools([toolCall], dummyContext, {
        permissionMode: "default",
        permissionSettings: {
          mode: "default",
          allow: [],
          deny: ["Write"],
        },
      });

      const execution = result.executions[0];
      assert.ok(execution);
      assert.equal(execution.result.isError, true);
      assert.match(String(execution.result.content), /Permission denied for Write/);
    } finally {
      restoreHome();
      await rmRetry(tmpDir);
    }
  });

  it("enforces hook explicit deny on otherwise allowed tools", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-def22-hookdeny-"));
    const restoreHome = isolateHome(tmpDir);

    try {
      await fs.mkdir(path.join(tmpDir, ".easy-agent"), { recursive: true });
      await fs.writeFile(
        path.join(tmpDir, ".easy-agent", "settings.json"),
        JSON.stringify({
          hooks: {
            PreToolUse: [
              {
                matcher: "Read",
                hooks: [
                  {
                    type: "command",
                    command: "echo '{\"hookSpecificOutput\":{\"permissionDecision\":\"deny\",\"permissionDecisionReason\":\"Blocked by security hook\"}}'",
                  },
                ],
              },
            ],
          },
        }),
      );
      _resetHooksSettingsCache();

      const toolCall: ToolUseBlock = {
        type: "tool_use",
        id: "call-3",
        name: "Read",
        input: { file_path: "package.json" },
      };

      const dummyContext: ToolContext = {
        cwd: tmpDir,
        sessionId: "test-session",
      };

      const result = await runTools([toolCall], dummyContext, {
        permissionMode: "default",
        permissionSettings: {
          mode: "default",
          allow: ["Read"],
          deny: [],
        },
      });

      const execution = result.executions[0];
      assert.ok(execution);
      assert.equal(execution.result.isError, true);
      assert.match(String(execution.result.content), /Blocked by.*security hook|Permission denied/);
    } finally {
      restoreHome();
      await rmRetry(tmpDir);
    }
  });

  it("allows hook allow to upgrade ask to allow when not denied", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-def22-hookallow-"));
    const restoreHome = isolateHome(tmpDir);

    try {
      await fs.mkdir(path.join(tmpDir, ".easy-agent"), { recursive: true });
      await fs.writeFile(
        path.join(tmpDir, ".easy-agent", "settings.json"),
        JSON.stringify({
          hooks: {
            PreToolUse: [
              {
                matcher: "Write",
                hooks: [
                  {
                    type: "command",
                    command: "echo '{\"hookSpecificOutput\":{\"permissionDecision\":\"allow\"}}'",
                  },
                ],
              },
            ],
          },
        }),
      );
      _resetHooksSettingsCache();

      const toolCall: ToolUseBlock = {
        type: "tool_use",
        id: "call-4",
        name: "Write",
        input: { file_path: "allowed.txt", content: "written via hook allow" },
      };

      const dummyContext: ToolContext = {
        cwd: tmpDir,
        sessionId: "test-session",
      };

      // In default mode without auto-approval, Write normally requires ask
      const result = await runTools([toolCall], dummyContext, {
        permissionMode: "default",
        permissionSettings: {
          mode: "default",
          allow: [],
          deny: [],
        },
      });

      const execution = result.executions[0];
      assert.ok(execution);
      // Because hook allowed it, it executed without prompting or error
      assert.ok(!execution.result.isError, "Write should succeed without error");
      const writtenContent = await fs.readFile(path.join(tmpDir, "allowed.txt"), "utf-8");
      assert.equal(writtenContent, "written via hook allow");
    } finally {
      restoreHome();
      await rmRetry(tmpDir);
    }
  });
});
