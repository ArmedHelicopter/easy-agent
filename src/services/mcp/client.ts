/**
 * MCP client connection management.
 *
 * Provides:
 *   - Stdio, SSE, and Streamable HTTP client transports
 *   - Auto-reconnection state machine with exponential backoff & jitter
 *   - Dynamic resource subscription notifications (`notifications/resources/updated`)
 *   - Live tool list update synchronization (`notifications/tools/list_changed`)
 *   - Process cleanup & escalation
 */

import { EventEmitter } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  ToolListChangedNotificationSchema,
  ResourceUpdatedNotificationSchema,
  ResourceListChangedNotificationSchema,
} from "@modelcontextprotocol/sdk/types.js";
import type {
  ConnectedMcpServer,
  McpServerConfig,
  McpServerConnection,
  ScopedMcpServerConfig,
} from "./types.js";
import {
  createHttpTransport,
  createSseTransport,
  createStdioTransport,
  createTransportBundle,
  type TransportBundle,
} from "./transports.js";
import { mcpReconnectManager, calculateBackoffDelay } from "./reconnect.js";
import { mcpSubscriptionManager } from "./subscriptions.js";
import {
  getMcpRegistry,
  getMcpRegistryEntry,
  setMcpRegistryEntry,
} from "./registry.js";
import { fetchToolsForConnection } from "./fetchTools.js";
import { registerMcpTools } from "../../tools/index.js";
import type { Tool } from "../../tools/Tool.js";
import { debugLog, logWarn } from "../../utils/log.js";

export {
  createSseTransport,
  createHttpTransport,
  createStdioTransport,
  calculateBackoffDelay,
};

// ─── Connect timeout ─────────────────────────────────────────────────

const CONNECT_TIMEOUT_MS = 30_000;

function getConnectTimeoutMs(): number {
  const env = parseInt(process.env.MCP_CONNECT_TIMEOUT || "", 10);
  return Number.isFinite(env) && env > 0 ? env : CONNECT_TIMEOUT_MS;
}

// ─── Connection cache ────────────────────────────────────────────────

function getCacheKey(name: string, config: ScopedMcpServerConfig): string {
  if (config.type === "http" || config.type === "sse") {
    return `${name}:${JSON.stringify({
      type: config.type,
      url: config.url,
      headers: config.headers,
    })}`;
  }
  return `${name}:${JSON.stringify({
    type: "stdio",
    command: config.command,
    args: config.args,
    env: config.env,
  })}`;
}

const connectionCache = new Map<string, Promise<McpServerConnection>>();

/** Track active connections for shutdown cleanup. */
const activeConnections = new Map<string, ConnectedMcpServer>();

/** Flatten every registered MCP server's tools and push them to the global Tool registry. */
export function refreshGlobalToolRegistry(): void {
  const allTools = getMcpRegistry().flatMap((entry) => entry.tools);
  registerMcpTools(allTools);
}

// Wire the reconnect manager with connection helpers
mcpReconnectManager.setConnectFunctions(
  connectToServer,
  evictServerConnection,
  refreshGlobalToolRegistry,
);

// ─── Live Tool Reloading ─────────────────────────────────────────────

/**
 * Reloads tools for a connected MCP server and synchronizes the global tool registry.
 * Triggered by `notifications/tools/list_changed` or manual refresh.
 */
export async function reloadServerTools(name: string): Promise<Tool[]> {
  const entry = getMcpRegistryEntry(name);
  if (!entry || entry.connection.type !== "connected") {
    debugLog("mcp", `[${name}] Cannot reload tools: server not in connected state`);
    return [];
  }

  try {
    const tools = await fetchToolsForConnection(entry.connection as ConnectedMcpServer);
    setMcpRegistryEntry(name, entry.connection, tools);
    refreshGlobalToolRegistry();
    mcpClientManager.emit("tool_list_changed", { serverName: name });
    debugLog("mcp", `[${name}] Reloaded ${tools.length} tool(s) via live notification`);
    return tools;
  } catch (error) {
    logWarn(`[${name}] Failed to reload tools: ${(error as Error).message}`);
    return [];
  }
}

// ─── McpClientManager Class ──────────────────────────────────────────

export class McpClientManager extends EventEmitter {
  /**
   * Connects to an MCP server given its configuration.
   */
  public async connect(serverName: string, config: McpServerConfig): Promise<Client> {
    const scopedConfig: ScopedMcpServerConfig = {
      ...config,
      scope: "project" as import("../../config/sources.js").SettingSource,
    };
    const connection = await connectToServer(serverName, scopedConfig);
    if (connection.type === "connected") {
      return connection.client;
    }
    throw new Error(
      `Failed to connect to MCP server '${serverName}': ${
        connection.type === "failed" ? connection.error : connection.type
      }`,
    );
  }

  /**
   * Triggers an exponential backoff auto-reconnect cycle for an existing server.
   */
  public async reconnectWithBackoff(serverName: string): Promise<Client> {
    const entry = getMcpRegistryEntry(serverName);
    if (!entry) {
      throw new Error(`MCP server '${serverName}' is not registered`);
    }
    const connection = await mcpReconnectManager.scheduleReconnect(
      serverName,
      entry.connection.config,
    );
    if (connection.type === "connected") {
      return (connection as ConnectedMcpServer).client;
    }
    throw new Error(
      `Reconnection to MCP server '${serverName}' failed: ${
        connection.type === "failed" ? connection.error : connection.type
      }`,
    );
  }

  /**
   * Subscribes to dynamic resource updates.
   */
  public async subscribeResource(serverName: string, uri: string): Promise<void> {
    const entry = getMcpRegistryEntry(serverName);
    const client = entry?.connection.type === "connected" ? entry.connection.client : undefined;
    await mcpSubscriptionManager.subscribe(serverName, uri, client);
  }

  /**
   * Unsubscribes from dynamic resource updates.
   */
  public async unsubscribeResource(serverName: string, uri: string): Promise<void> {
    const entry = getMcpRegistryEntry(serverName);
    const client = entry?.connection.type === "connected" ? entry.connection.client : undefined;
    await mcpSubscriptionManager.unsubscribe(serverName, uri, client);
  }
}

export const mcpClientManager = new McpClientManager();

let unsubscribeResourceForwarder: (() => void) | undefined;

/** Install the singleton subscription → EventEmitter forwarder at most once (DEF-40). */
export function installMcpResourceForwarder(): void {
  if (unsubscribeResourceForwarder) return;
  unsubscribeResourceForwarder = mcpSubscriptionManager.onResourceUpdated((event) => {
    mcpClientManager.emit("resource_updated", event);
  });
}

export function uninstallMcpResourceForwarder(): void {
  if (!unsubscribeResourceForwarder) return;
  unsubscribeResourceForwarder();
  unsubscribeResourceForwarder = undefined;
}

installMcpResourceForwarder();

// ─── connectToServer ─────────────────────────────────────────────────

/**
 * Connect to a single MCP server. Cached per (name + config).
 */
export function connectToServer(
  name: string,
  config: ScopedMcpServerConfig,
): Promise<McpServerConnection> {
  const key = getCacheKey(name, config);
  const cached = connectionCache.get(key);
  if (cached) return cached;

  const promise = doConnect(name, config);
  connectionCache.set(key, promise);

  void promise.then((conn) => {
    if (conn.type === "connected") {
      activeConnections.set(name, conn);
    }
  });

  return promise;
}

async function doConnect(
  name: string,
  config: ScopedMcpServerConfig,
): Promise<McpServerConnection> {
  const summary =
    config.type === "http" || config.type === "sse"
      ? `${config.type} ${config.url}`
      : `stdio ${config.command} ${(config.args ?? []).join(" ")}`.trim();
  debugLog("mcp", `[${name}] connecting (${summary})`);

  let bundle: TransportBundle;
  try {
    bundle = createTransportBundle(name, config);
  } catch (error) {
    const err = (error as Error).message;
    logWarn(`MCP server '${name}' failed to initialize transport: ${err}`);
    return { name, type: "failed", config, error: err };
  }

  const client = new Client(
    { name: "easy-agent", version: "0.1.0" },
    {
      capabilities: {
        roots: {},
      },
    },
  );

  let intentionalClose = false;

  // 1. Hook up live notification listeners
  try {
    client.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
      debugLog("mcp", `[${name}] Received notifications/tools/list_changed; refreshing tools`);
      await reloadServerTools(name);
    });
  } catch (error) {
    debugLog("mcp", `[${name}] Tool list notification setup failed: ${(error as Error).message}`);
  }

  try {
    client.setNotificationHandler(ResourceUpdatedNotificationSchema, (notification) => {
      const uri = notification.params?.uri;
      if (uri) {
        debugLog("mcp", `[${name}] Received notifications/resources/updated for ${uri}`);
        mcpSubscriptionManager.notifyUpdated(name, uri);
      }
    });
  } catch (error) {
    debugLog("mcp", `[${name}] Resource updated notification setup failed: ${(error as Error).message}`);
  }

  try {
    client.setNotificationHandler(ResourceListChangedNotificationSchema, () => {
      debugLog("mcp", `[${name}] Received notifications/resources/list_changed`);
      mcpSubscriptionManager.notifyListChanged(name);
    });
  } catch (error) {
    debugLog("mcp", `[${name}] Resource list notification setup failed: ${(error as Error).message}`);
  }

  const connectPromise = client.connect(bundle.transport);
  const timeoutMs = getConnectTimeoutMs();

  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(new Error(`MCP server '${name}' connection timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    await Promise.race([connectPromise, timeoutPromise]);
  } catch (error) {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    const errMsg = (error as Error).message;
    const stderrTail = bundle.collectStderrTail();
    const detail = stderrTail ? `${errMsg} (stderr: ${stderrTail.slice(0, 200).trim()})` : errMsg;
    logWarn(`MCP server '${name}' failed to connect: ${detail}`);
    try {
      await bundle.transport.close();
    } catch {
      /* best-effort */
    }
    return { name, type: "failed", config, error: detail };
  }
  if (timeoutHandle) clearTimeout(timeoutHandle);

  // 2. Hook up transport error & close listeners for auto-reconnect on established connection
  const onTransportDrop = (reason: string) => {
    if (intentionalClose) return;
    debugLog("mcp", `[${name}] Transport dropped (${reason}); scheduling auto-reconnect`);
    void mcpReconnectManager.scheduleReconnect(name, config, reason);
  };

  const transport = bundle.transport;
  const originalOnClose = transport.onclose;
  transport.onclose = () => {
    if (originalOnClose) originalOnClose();
    onTransportDrop("Transport closed");
  };

  const originalOnError = transport.onerror;
  transport.onerror = (err: Error) => {
    if (originalOnError) originalOnError(err);
    onTransportDrop(`Transport error: ${err.message}`);
  };

  const capabilities = client.getServerCapabilities();
  const serverVersion = client.getServerVersion();
  debugLog(
    "mcp",
    `[${name}] connected via ${bundle.describe} (server=${serverVersion?.name ?? "?"} v${serverVersion?.version ?? "?"} caps=${JSON.stringify(
      {
        tools: !!capabilities?.tools,
        resources: !!capabilities?.resources,
        prompts: !!capabilities?.prompts,
      },
    )})`,
  );

  let cleaned = false;
  const cleanup = async (preserveReconnectSession = false): Promise<void> => {
    if (cleaned) return;
    cleaned = true;
    intentionalClose = true;
    if (!preserveReconnectSession) {
      mcpReconnectManager.cancel(name);
    }

    if (activeConnections.get(name)?.client === client) {
      activeConnections.delete(name);
    }
    transport.onclose = originalOnClose;
    transport.onerror = originalOnError;
    await bundle.preCleanup();
    try {
      await client.close();
    } catch (error) {
      debugLog("mcp", `[${name}] client.close error: ${(error as Error).message}`);
    }
  };

  return {
    name,
    type: "connected",
    client,
    capabilities,
    serverInfo: serverVersion
      ? { name: serverVersion.name ?? name, version: serverVersion.version ?? "?" }
      : undefined,
    config,
    cleanup,
  };
}

// ─── Reconnect / disconnect ─────────────────────────────────────────

/**
 * Evict cached in-flight connection promise and dispose active connection
 * without cancelling any active auto-reconnect session.
 */
export async function evictServerConnection(
  name: string,
  config: ScopedMcpServerConfig,
  preserveReconnectSession = false,
): Promise<void> {
  const key = getCacheKey(name, config);
  const pending = connectionCache.get(key);
  connectionCache.delete(key);
  const existing = activeConnections.get(name);
  if (existing) {
    if (activeConnections.get(name) === existing) activeConnections.delete(name);
    try {
      await existing.cleanup(preserveReconnectSession);
    } catch (error) {
      debugLog("mcp", `[${name}] cleanup during evict failed: ${(error as Error).message}`);
    }
  }

  if (pending) {
    const resolved = await pending.catch(() => undefined);
    if (resolved?.type === "connected" && resolved !== existing) {
      if (activeConnections.get(name) === resolved) activeConnections.delete(name);
      try {
        await resolved.cleanup(preserveReconnectSession);
      } catch (error) {
        debugLog(
          "mcp",
          `[${name}] cleanup of in-flight connection failed: ${(error as Error).message}`,
        );
      }
    }
  }
}

export async function clearServerCache(name: string, config: ScopedMcpServerConfig): Promise<void> {
  mcpReconnectManager.cancel(name);
  await evictServerConnection(name, config);
}

// ─── Process-level cleanup ──────────────────────────────────────────

let cleanupRegistered = false;

export function registerMcpProcessCleanup(): void {
  if (cleanupRegistered) return;
  cleanupRegistered = true;

  const runCleanup = async (): Promise<void> => {
    mcpReconnectManager.cancelAll();
    const conns = Array.from(activeConnections.values());
    activeConnections.clear();
    await Promise.allSettled(conns.map((c) => c.cleanup()));
  };

  const onSignal = (signal: NodeJS.Signals) => {
    debugLog("mcp", `received ${signal}, cleaning up MCP servers`);
    void runCleanup();
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  process.once("beforeExit", () => {
    void runCleanup();
  });
}

export function getActiveMcpConnections(): readonly ConnectedMcpServer[] {
  return Array.from(activeConnections.values());
}

export function _resetMcpClientForTesting(): void {
  mcpReconnectManager.cancelAll();
  mcpSubscriptionManager.clear();
  connectionCache.clear();
  activeConnections.clear();
  mcpClientManager.removeAllListeners();
  uninstallMcpResourceForwarder();
  installMcpResourceForwarder();
}
