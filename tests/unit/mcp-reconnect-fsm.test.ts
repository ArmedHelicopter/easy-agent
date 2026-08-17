import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { McpReconnectManager } from "../../src/services/mcp/reconnect.js";
import type { McpServerConnection, ScopedMcpServerConfig } from "../../src/services/mcp/types.js";

describe("DEF-01: MCP Reconnect FSM Session Retention & Exponential Backoff", () => {
  const sampleConfig: ScopedMcpServerConfig = {
    type: "stdio",
    command: "node",
    args: ["server.js"],
    scope: "project",
  };

  it("does not destroy reconnect session when cleanupFn is invoked with preserveReconnectSession", async () => {
    const manager = new McpReconnectManager();
    manager.setDefaultPolicy({
      initialDelayMs: 10,
      maxDelayMs: 100,
      maxRetries: 3,
      jitter: 0,
      autoReconnect: true,
    });

    let cleanupCallCount = 0;
    let connectCallCount = 0;
    let cleanupPreserveArg: boolean | undefined;

    manager.setConnectFunctions(
      async (name, config) => {
        connectCallCount++;
        // First 2 attempts fail, 3rd succeeds
        if (connectCallCount < 3) {
          throw new Error(`Simulated connection drop #${connectCallCount}`);
        }
        return {
          name,
          type: "connected",
          client: {} as any,
          capabilities: {},
          config,
          cleanup: async () => {},
        };
      },
      async (name, config, preserveReconnectSession) => {
        cleanupCallCount++;
        cleanupPreserveArg = preserveReconnectSession;
        // Verify that if preserveReconnectSession is true, cancel is NOT called
        if (!preserveReconnectSession) {
          manager.cancel(name);
        }
      },
    );

    // Initial drop triggers scheduleReconnect
    const reconnectPromise = manager.scheduleReconnect("test-server", sampleConfig, "initial drop");
    const result = await reconnectPromise;

    assert.strictEqual(cleanupPreserveArg, true, "cleanupFn was called with preserveReconnectSession = true");
    assert.strictEqual(result.type, "connected", "Reconnection eventually succeeded");
    assert.strictEqual(connectCallCount, 3, "Incremented attempt count without resetting to 1");
    assert.strictEqual(cleanupCallCount, 3, "Cleaned up stale connections on each retry");
  });

  it("terminates with failed status when maxRetries is exceeded", async () => {
    const manager = new McpReconnectManager();
    manager.setDefaultPolicy({
      initialDelayMs: 5,
      maxDelayMs: 50,
      maxRetries: 2,
      jitter: 0,
      autoReconnect: true,
    });

    let connectAttempts = 0;
    manager.setConnectFunctions(
      async (name, config) => {
        connectAttempts++;
        throw new Error("Persistent transport failure");
      },
      async (name, config, preserve) => {},
    );

    const result = await manager.scheduleReconnect("failing-server", sampleConfig, "down");
    assert.strictEqual(result.type, "failed");
    assert.ok(result.error.includes("Auto-reconnection failed after 2 attempt(s)"));
    assert.strictEqual(connectAttempts, 2);
    assert.strictEqual(manager.isReconnecting("failing-server"), false);
  });
});
