import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  McpSubscriptionManager,
  calculateBackoffDelay,
  mcpSubscriptionManager,
} from "../../src/services/mcp/index.js";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  clearMcpRegistry,
  setMcpRegistryEntry,
  getMcpRegistryEntry,
  onRegistryChange,
} from "../../src/services/mcp/registry.js";
import {
  reloadServerTools,
  mcpClientManager,
  _resetMcpClientForTesting,
} from "../../src/services/mcp/client.js";
import type { ConnectedMcpServer } from "../../src/types/mcp.js";

describe("MCP Subscriptions & Backoff Unit Tests", () => {
  beforeEach(() => {
    _resetMcpClientForTesting();
    clearMcpRegistry();
  });

  describe("1. Exponential Backoff & Jitter Calculation", () => {
    it("computes exponential backoff progression for default policy", () => {
      // With rng returning 0.5 (neutral jitter = 1.0)
      const neutralRng = () => 0.5;

      const d1 = calculateBackoffDelay(1, undefined, neutralRng);
      assert.equal(d1, 1000, "Attempt 1 should have base delay 1000ms");

      const d2 = calculateBackoffDelay(2, undefined, neutralRng);
      assert.equal(d2, 2000, "Attempt 2 should have base delay 2000ms");

      const d3 = calculateBackoffDelay(3, undefined, neutralRng);
      assert.equal(d3, 4000, "Attempt 3 should have base delay 4000ms");

      const d4 = calculateBackoffDelay(4, undefined, neutralRng);
      assert.equal(d4, 8000, "Attempt 4 should have base delay 8000ms");

      const d5 = calculateBackoffDelay(5, undefined, neutralRng);
      assert.equal(d5, 16000, "Attempt 5 should have base delay 16000ms");

      const d6 = calculateBackoffDelay(6, undefined, neutralRng);
      assert.equal(d6, 30000, "Attempt 6 should be capped at maxDelay 30000ms");
    });

    it("applies uniform random jitter within configured bounds", () => {
      const minRng = () => 0; // -20% jitter
      const maxRng = () => 1; // +20% jitter

      const minDelay = calculateBackoffDelay(1, { jitter: 0.2 }, minRng);
      const maxDelay = calculateBackoffDelay(1, { jitter: 0.2 }, maxRng);

      assert.equal(minDelay, 800, "Min jitter should be 800ms (1000 - 20%)");
      assert.equal(maxDelay, 1200, "Max jitter should be 1200ms (1000 + 20%)");

      // Test with custom policy
      const customPolicy = {
        initialDelayMs: 500,
        backoffMultiplier: 3.0,
        maxDelayMs: 10000,
        jitter: 0.1, // +/- 10%
      };

      const customD1Min = calculateBackoffDelay(1, customPolicy, minRng);
      const customD1Max = calculateBackoffDelay(1, customPolicy, maxRng);
      assert.equal(customD1Min, 450);
      assert.equal(customD1Max, 550);

      const customD2Neutral = calculateBackoffDelay(2, customPolicy, () => 0.5);
      assert.equal(customD2Neutral, 1500, "Attempt 2 should be 500 * 3 = 1500ms");
    });

    it("guarantees delay is never negative even with extreme jitter", () => {
      const delay = calculateBackoffDelay(1, { initialDelayMs: 10, jitter: 1.5 }, () => 0);
      assert.ok(delay >= 0, "Delay must be >= 0");
    });
  });

  describe("2. McpSubscriptionManager State Management", () => {
    it("tracks subscriptions per server and URI", async () => {
      const manager = new McpSubscriptionManager();

      await manager.subscribe("db-server", "postgres://schema/users");
      await manager.subscribe("db-server", "postgres://schema/orders");
      await manager.subscribe("fs-server", "file:///workspace/src");

      assert.equal(manager.hasSubscription("db-server", "postgres://schema/users"), true);
      assert.equal(manager.hasSubscription("db-server", "postgres://schema/orders"), true);
      assert.equal(manager.hasSubscription("fs-server", "file:///workspace/src"), true);
      assert.equal(manager.hasSubscription("db-server", "file:///workspace/src"), false);

      const dbSubs = manager.getSubscriptions("db-server");
      assert.equal(dbSubs.length, 2);
      assert.ok(dbSubs.some((s) => s.uri === "postgres://schema/users"));
      assert.ok(dbSubs.some((s) => s.uri === "postgres://schema/orders"));

      const allSubs = manager.getSubscriptions();
      assert.equal(allSubs.length, 3);
    });

    it("handles unsubscribe and cleanup operations correctly", async () => {
      const manager = new McpSubscriptionManager();

      await manager.subscribe("serverA", "res://1");
      await manager.subscribe("serverA", "res://2");
      await manager.subscribe("serverB", "res://3");

      await manager.unsubscribe("serverA", "res://1");
      assert.equal(manager.hasSubscription("serverA", "res://1"), false);
      assert.equal(manager.hasSubscription("serverA", "res://2"), true);

      manager.clearServer("serverA");
      assert.equal(manager.getSubscriptions("serverA").length, 0);
      assert.equal(manager.hasSubscription("serverB", "res://3"), true);

      manager.clear();
      assert.equal(manager.getSubscriptions().length, 0);
    });

    it("resubscribes all tracked URIs on server reconnect", async () => {
      const manager = new McpSubscriptionManager();
      await manager.subscribe("server1", "uri://a");
      await manager.subscribe("server1", "uri://b");

      const subscribedRequests: string[] = [];
      const mockClient = {
        request: async (req: { method: string; params?: { uri?: string } }) => {
          if (req.method === "resources/subscribe" && req.params?.uri) {
            subscribedRequests.push(req.params.uri);
          }
          return {};
        },
      } as unknown as Client;

      await manager.resubscribeAll("server1", mockClient);

      assert.equal(subscribedRequests.length, 2);
      assert.ok(subscribedRequests.includes("uri://a"));
      assert.ok(subscribedRequests.includes("uri://b"));
    });
  });

  describe("3. Notification Dispatching and Listeners", () => {
    it("notifies listeners on resource updated events", () => {
      const manager = new McpSubscriptionManager();
      const events: Array<{ serverName: string; uri: string }> = [];

      const unsubscribe = manager.onResourceUpdated((e) => {
        events.push(e);
      });

      manager.notifyUpdated("server1", "res://data1");
      manager.notifyUpdated("server2", "res://data2");

      assert.equal(events.length, 2);
      assert.deepEqual(events[0], { serverName: "server1", uri: "res://data1" });
      assert.deepEqual(events[1], { serverName: "server2", uri: "res://data2" });

      unsubscribe();
      manager.notifyUpdated("server1", "res://data3");
      assert.equal(events.length, 2, "Unsubscribed listener should not receive updates");
    });

    it("notifies listeners on resource list changed events", () => {
      const manager = new McpSubscriptionManager();
      let listChangedCount = 0;
      let notifiedServer = "";

      const unsubscribe = manager.onResourceListChanged((e) => {
        listChangedCount++;
        notifiedServer = e.serverName;
      });

      manager.notifyListChanged("api-server");
      assert.equal(listChangedCount, 1);
      assert.equal(notifiedServer, "api-server");

      unsubscribe();
      manager.notifyListChanged("api-server");
      assert.equal(listChangedCount, 1);
    });

    it("isolates errors in listener callbacks", () => {
      const manager = new McpSubscriptionManager();
      let secondCalled = false;

      manager.onResourceUpdated(() => {
        throw new Error("Faulty listener");
      });
      manager.onResourceUpdated(() => {
        secondCalled = true;
      });

      // Should not throw
      manager.notifyUpdated("test-server", "res://test");
      assert.equal(secondCalled, true, "Second listener should still execute");
    });
  });

  describe("4. Tool List Live Synchronization & Registry Events", () => {
    it("emits registry change events when entries are added or removed", () => {
      let changeCount = 0;
      const unsubscribe = onRegistryChange(() => {
        changeCount++;
      });

      setMcpRegistryEntry(
        "srv1",
        {
          name: "srv1",
          type: "connected",
          client: {} as Client,
          capabilities: {},
          config: { type: "stdio", command: "echo", scope: "project" as any },
          cleanup: async () => {},
        },
        [],
      );

      assert.equal(changeCount, 1);

      clearMcpRegistry();
      assert.equal(changeCount, 2);

      unsubscribe();
      setMcpRegistryEntry(
        "srv2",
        {
          name: "srv2",
          type: "failed",
          config: { type: "stdio", command: "echo", scope: "project" as any },
          error: "failed",
        },
        [],
      );
      assert.equal(changeCount, 2);
    });

    it("reloads tools and updates registry via reloadServerTools", async () => {
      const mockToolsResult = {
        tools: [
          {
            name: "dynamic_calc",
            description: "Calculates numbers",
            inputSchema: { type: "object" },
          },
        ],
      };

      const mockClient = {
        getServerCapabilities: () => ({ tools: {} }),
        getServerVersion: () => ({ name: "test-srv", version: "1.0.0" }),
        request: async (req: { method: string }) => {
          if (req.method === "tools/list") {
            return mockToolsResult;
          }
          return {};
        },
      } as unknown as Client;

      const mockConnection: ConnectedMcpServer = {
        name: "dyn-srv",
        type: "connected",
        client: mockClient,
        capabilities: { tools: {} },
        config: { type: "stdio", command: "test", scope: "project" as any },
        cleanup: async () => {},
      };

      setMcpRegistryEntry("dyn-srv", mockConnection, []);

      let toolListChangedEmitted = false;
      mcpClientManager.once("tool_list_changed", (e) => {
        if (e.serverName === "dyn-srv") {
          toolListChangedEmitted = true;
        }
      });

      const loadedTools = await reloadServerTools("dyn-srv");

      assert.equal(loadedTools.length, 1);
      assert.equal(loadedTools[0].name, "mcp__dyn-srv__dynamic_calc");
      assert.equal(toolListChangedEmitted, true);

      const entry = getMcpRegistryEntry("dyn-srv");
      assert.equal(entry?.tools.length, 1);
    });
  });

  describe("5. McpClientManager Facade", () => {
    it("subscribes and unsubscribes resources via manager facade", async () => {
      await mcpClientManager.subscribeResource("my-server", "custom://uri");
      assert.equal(mcpSubscriptionManager.hasSubscription("my-server", "custom://uri"), true);

      await mcpClientManager.unsubscribeResource("my-server", "custom://uri");
      assert.equal(mcpSubscriptionManager.hasSubscription("my-server", "custom://uri"), false);
    });

    it("emits resource_updated event on mcpClientManager when resource updates", () => {
      let receivedEvent: { serverName: string; uri: string } | null = null;
      mcpClientManager.once("resource_updated", (event) => {
        receivedEvent = event;
      });

      mcpSubscriptionManager.notifyUpdated("live-server", "event://data");
      assert.deepEqual(receivedEvent, { serverName: "live-server", uri: "event://data" });
    });
  });
});
