import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { executeHookCommand } from "../../src/hooks/executor.js";

describe("Unit: DEF-26 Child Process Stdin Stream EPIPE Resistance", () => {
  it("executes hook command that exits immediately without reading stdin without throwing unhandled EPIPE", async () => {
    // A command that exits immediately with 0 without reading standard input
    const result = await executeHookCommand({
      hook: {
        type: "command",
        command: "exit 0",
      },
      hookEvent: "PreToolUse",
      hookName: "test-epipe-ignore",
      hookInput: {
        hook_event_name: "PreToolUse",
        session_id: "s1",
        cwd: process.cwd(),
        tool_name: "Bash",
        tool_input: { largePayload: "A".repeat(1024 * 128) }, // 128KB payload to trigger async flush
        tool_use_id: "tu-epipe-test",
      },
      cwd: process.cwd(),
    });

    assert.equal(result.outcome, "success");
    assert.equal(result.exitCode, 0);
  });
});
