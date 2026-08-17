import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as http from "node:http";
import * as fs from "node:fs/promises";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  SubscribeRequestSchema,
  UnsubscribeRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import {
  connectToServer,
  clearServerCache,
  _resetMcpClientForTesting,
  mcpClientManager,
  refreshGlobalToolRegistry,
} from "../../src/services/mcp/client.js";
import { fetchToolsForConnection } from "../../src/services/mcp/fetchTools.js";
import { mcpSubscriptionManager } from "../../src/services/mcp/subscriptions.js";
import { mcpReconnectManager } from "../../src/services/mcp/reconnect.js";
import {
  clearMcpRegistry,
  getMcpRegistryEntry,
  setMcpRegistryEntry,
} from "../../src/services/mcp/registry.js";
import { registerMcpTools, findToolByName } from "../../src/tools/index.js";
import { buildMcpToolName } from "../../src/services/mcp/mcpStringUtils.js";
import type { ConnectedMcpServer, ScopedMcpServerConfig } from "../../src/types/mcp.js";
import type { ToolContext } from "../../src/tools/Tool.js";

const toolContext: ToolContext = { cwd: process.cwd() };

describe("MCP Resilience, SSE Transport & Subscriptions Integration Tests", () => {
  let tmpDirs: string[] = [];

  beforeEach(() => {
    _resetMcpClientForTesting();
    clearMcpRegistry();
    registerMcpTools([]);
  });

  afterEach(async () => {
    _resetMcpClientForTesting();
    clearMcpRegistry();
    registerMcpTools([]);
    for (const dir of tmpDirs) {
      try {
        await fs.rm(dir, { recursive: true, force: true });
      } catch {
        /* cleanup best effort */
      }
    }
    tmpDirs = [];
  });

  describe("1. Real SSE Transport & Tool Execution", () => {
    it("connects over SSE transport, discovers tools, and executes tool calls", async () => {
      let serverTransport: SSEServerTransport | undefined;
      const seenHeaders: string[] = [];
      const EXPECTED_BEARER = "Bearer sse-secret-token";

      const server = new Server(
        { name: "test-sse-server", version: "1.0.0" },
        { capabilities: { tools: {}, resources: { subscribe: true } } },
      );

      server.setRequestHandler(ListToolsRequestSchema, async () => ({
        tools: [
          {
            name: "calculate_sum",
            description: "Add two numbers together.",
            inputSchema: {
              type: "object",
              properties: {
                a: { type: "number" },
                b: { type: "number" },
              },
              required: ["a", "b"],
            },
          },
        ],
      }));

      server.setRequestHandler(CallToolRequestSchema, async (req) => {
        if (req.params.name === "calculate_sum") {
          const args = req.params.arguments as { a?: number; b?: number };
          const sum = (args?.a ?? 0) + (args?.b ?? 0);
          return {
            content: [{ type: "text", text: `result=${sum}` }],
          };
        }
        return { content: [{ type: "text", text: "unknown tool" }], isError: true };
      });

      const httpServer = http.createServer(async (req, res) => {
        const auth = req.headers.authorization;
        if (auth) seenHeaders.push(auth);

        if (req.url === "/sse" && req.method === "GET") {
          serverTransport = new SSEServerTransport("/messages", res);
          await server.connect(serverTransport);
          return;
        }

        if (req.url?.startsWith("/messages") && req.method === "POST") {
          if (serverTransport) {
            await serverTransport.handlePostMessage(req, res);
          } else {
            res.writeHead(500).end("SSE transport not ready");
          }
          return;
        }

        res.writeHead(404).end("Not found");
      });

      await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
      const address = httpServer.address() as { port: number };
      const sseUrl = `http://127.0.0.1:${address.port}/sse`;

      try {
        const config: ScopedMcpServerConfig = {
          type: "sse",
          url: sseUrl,
          headers: { Authorization: EXPECTED_BEARER },
          scope: "project" as any,
        };

        const connection = await connectToServer("sse-srv", config);
        assert.equal(connection.type, "connected", "Connection must be 'connected'");

        const connected = connection as ConnectedMcpServer;
        assert.equal(connected.capabilities?.tools !== undefined, true);

        // Fetch tools and verify registration
        const tools = await fetchToolsForConnection(connected);
        setMcpRegistryEntry("sse-srv", connected, tools);
        refreshGlobalToolRegistry();

        assert.equal(tools.length, 1);
        assert.equal(tools[0].name, "mcp__sse-srv__calculate_sum");

        const toolName = buildMcpToolName("sse-srv", "calculate_sum");
        const tool = findToolByName(toolName);
        assert.ok(tool, `Tool ${toolName} must be present in registry`);

        const result = await tool.call({ a: 15, b: 27 }, toolContext);
        assert.equal(result.isError, false);
        assert.equal(result.content, "result=42");

        assert.ok(
          seenHeaders.includes(EXPECTED_BEARER),
          "Server must have received bearer token in request headers",
        );

        await connection.cleanup();
      } finally {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
    });
  });

  describe("2. Live Tool List Synchronization via Server Notifications", () => {
    it("dynamically updates tool registry upon receiving notifications/tools/list_changed", async () => {
      let serverTransport: SSEServerTransport | undefined;
      const toolsList = [
        {
          name: "initial_tool",
          description: "Initial tool description",
          inputSchema: { type: "object" },
        },
      ];

      const server = new Server(
        { name: "dynamic-tools-server", version: "1.0.0" },
        { capabilities: { tools: { listChanged: true } } },
      );

      server.setRequestHandler(ListToolsRequestSchema, async () => ({
        tools: toolsList,
      }));

      const httpServer = http.createServer(async (req, res) => {
        if (req.url === "/sse" && req.method === "GET") {
          serverTransport = new SSEServerTransport("/messages", res);
          await server.connect(serverTransport);
          return;
        }
        if (req.url?.startsWith("/messages") && req.method === "POST") {
          if (serverTransport) {
            await serverTransport.handlePostMessage(req, res);
          }
          return;
        }
        res.writeHead(404).end();
      });

      await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
      const address = httpServer.address() as { port: number };

      try {
        const config: ScopedMcpServerConfig = {
          type: "sse",
          url: `http://127.0.0.1:${address.port}/sse`,
          scope: "project" as any,
        };

        const connection = await connectToServer("live-srv", config);
        assert.equal(connection.type, "connected");

        const tools = await fetchToolsForConnection(connection as ConnectedMcpServer);
        setMcpRegistryEntry("live-srv", connection, tools);
        refreshGlobalToolRegistry();

        assert.ok(findToolByName(buildMcpToolName("live-srv", "initial_tool")));

        // Dynamically add second tool to server
        toolsList.push({
          name: "second_tool",
          description: "Dynamically added tool",
          inputSchema: { type: "object" },
        });

        const toolListChangedPromise = new Promise<void>((resolve) => {
          mcpClientManager.once("tool_list_changed", (event) => {
            if (event.serverName === "live-srv") {
              resolve();
            }
          });
        });

        // Server sends notification to client
        await server.notification({
          method: "notifications/tools/list_changed",
        });

        // Wait for client to process notification and reload tools
        await toolListChangedPromise;

        const updatedTool = findToolByName(buildMcpToolName("live-srv", "second_tool"));
        assert.ok(updatedTool, "Newly added tool must be discovered and registered in global tool registry");

        await connection.cleanup();
      } finally {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
    });
  });

  describe("3. Dynamic Resource Subscriptions & Live Updates", () => {
    it("handles resource subscription lifecycle and dispatches updates", async () => {
      let serverTransport: SSEServerTransport | undefined;
      const subscribedUris: string[] = [];

      const server = new Server(
        { name: "resource-server", version: "1.0.0" },
        { capabilities: { resources: { subscribe: true } } },
      );

      server.setRequestHandler(SubscribeRequestSchema, async (req) => {
        subscribedUris.push(req.params.uri);
        return {};
      });

      server.setRequestHandler(UnsubscribeRequestSchema, async (req) => {
        const idx = subscribedUris.indexOf(req.params.uri);
        if (idx !== -1) subscribedUris.splice(idx, 1);
        return {};
      });

      const httpServer = http.createServer(async (req, res) => {
        if (req.url === "/sse" && req.method === "GET") {
          serverTransport = new SSEServerTransport("/messages", res);
          await server.connect(serverTransport);
          return;
        }
        if (req.url?.startsWith("/messages") && req.method === "POST") {
          if (serverTransport) {
            await serverTransport.handlePostMessage(req, res);
          }
          return;
        }
        res.writeHead(404).end();
      });

      await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
      const address = httpServer.address() as { port: number };

      try {
        const config: ScopedMcpServerConfig = {
          type: "sse",
          url: `http://127.0.0.1:${address.port}/sse`,
          scope: "project" as any,
        };

        const connection = await connectToServer("res-srv", config);
        assert.equal(connection.type, "connected");

        // Subscribe to a resource
        const TARGET_URI = "postgres://analytics/daily_active_users";
        await mcpSubscriptionManager.subscribe("res-srv", TARGET_URI, (connection as ConnectedMcpServer).client);

        assert.ok(subscribedUris.includes(TARGET_URI), "Server must have received subscribe request");
        assert.equal(mcpSubscriptionManager.hasSubscription("res-srv", TARGET_URI), true);

        // Listen for live update notification
        const updatePromise = new Promise<{ serverName: string; uri: string }>((resolve) => {
          mcpSubscriptionManager.onResourceUpdated((e) => {
            if (e.serverName === "res-srv" && e.uri === TARGET_URI) {
              resolve(e);
            }
          });
        });

        // Server fires notification
        await server.notification({
          method: "notifications/resources/updated",
          params: { uri: TARGET_URI },
        });

        const receivedEvent = await updatePromise;
        assert.equal(receivedEvent.serverName, "res-srv");
        assert.equal(receivedEvent.uri, TARGET_URI);

        // Unsubscribe
        await mcpSubscriptionManager.unsubscribe("res-srv", TARGET_URI, (connection as ConnectedMcpServer).client);
        assert.equal(mcpSubscriptionManager.hasSubscription("res-srv", TARGET_URI), false);
        assert.ok(!subscribedUris.includes(TARGET_URI), "Server must have received unsubscribe request");

        await connection.cleanup();
      } finally {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
    });
  });

  describe("4. Auto-Reconnection & Disconnect Recovery", () => {
    it("recovers connection and re-subscribes resources after dropped connection", async () => {
      let activeTransport: SSEServerTransport | undefined;
      let activeRes: http.ServerResponse | undefined;

      const createServerInstance = () => {
        const s = new Server(
          { name: "reconnecting-server", version: "1.0.0" },
          { capabilities: { tools: {}, resources: { subscribe: true } } },
        );
        s.setRequestHandler(ListToolsRequestSchema, async () => ({
          tools: [
            {
              name: "health_check",
              description: "Check server status",
              inputSchema: { type: "object" },
            },
          ],
        }));
        s.setRequestHandler(SubscribeRequestSchema, async () => ({}));
        return s;
      };

      let currentServer = createServerInstance();

      const httpServer = http.createServer(async (req, res) => {
        if (req.url === "/sse" && req.method === "GET") {
          currentServer = createServerInstance();
          activeRes = res;
          activeTransport = new SSEServerTransport("/messages", res);
          await currentServer.connect(activeTransport);
          return;
        }
        if (req.url?.startsWith("/messages") && req.method === "POST") {
          if (activeTransport) {
            await activeTransport.handlePostMessage(req, res);
          }
          return;
        }
        res.writeHead(404).end();
      });

      await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
      const address = httpServer.address() as { port: number };

      try {
        const config: ScopedMcpServerConfig = {
          type: "sse",
          url: `http://127.0.0.1:${address.port}/sse`,
          scope: "project" as any,
        };

        // Configure fast backoff for testing
        mcpReconnectManager.setPolicy("recon-srv", {
          initialDelayMs: 50,
          maxDelayMs: 200,
          backoffMultiplier: 2.0,
          maxRetries: 3,
          jitter: 0,
        });

        const connection = await connectToServer("recon-srv", config);
        assert.equal(connection.type, "connected");

        // Track a resource subscription before disconnect
        await mcpSubscriptionManager.subscribe("recon-srv", "metrics://cpu");

        // Simulate abrupt connection termination from server side
        if (activeRes) {
          activeRes.destroy();
        }

        // Trigger auto-reconnect cycle
        const reconnectedConn = await mcpReconnectManager.scheduleReconnect("recon-srv", config, "Simulated socket drop");
        assert.equal(reconnectedConn.type, "connected", "Server must successfully reconnect");

        // Verify registry reflects connected state
        const entry = getMcpRegistryEntry("recon-srv");
        assert.equal(entry?.connection.type, "connected");

        // Verify resource subscription was preserved
        assert.equal(mcpSubscriptionManager.hasSubscription("recon-srv", "metrics://cpu"), true);

        await (reconnectedConn as ConnectedMcpServer).cleanup();
      } finally {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
    });

    it("cancels auto-reconnect immediately when clearServerCache is called", async () => {
      const config: ScopedMcpServerConfig = {
        type: "stdio",
        command: "node",
        args: ["-e", "process.exit(1)"],
        scope: "project" as any,
      };

      mcpReconnectManager.setPolicy("cancelled-srv", {
        initialDelayMs: 5000,
        maxRetries: 5,
      });

      // Schedule reconnect with long delay
      void mcpReconnectManager.scheduleReconnect("cancelled-srv", config, "test error");
      assert.equal(mcpReconnectManager.isReconnecting("cancelled-srv"), true);

      // Cancel via clearServerCache
      await clearServerCache("cancelled-srv", config);
      assert.equal(mcpReconnectManager.isReconnecting("cancelled-srv"), false);
    });
  });
});
