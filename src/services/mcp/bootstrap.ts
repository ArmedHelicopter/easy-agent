/**
 * MCP startup orchestration.
 *
 * Called once from the CLI entrypoint before the React UI mounts. This is
 * the equivalent of the source's `prefetchAllMcpResources` /
 * `getMcpToolsCommandsAndResources` (client.ts:2228+).
 *
 * Flow:
 *   1. Load + validate `mcpServers` from settings.json
 *   2. Spawn every server in parallel (Promise.allSettled)
 *   3. For each connected server, fetch its tools/list
 *   4. Register the flat tool array into the global registry
 *   5. Install a SIGINT/SIGTERM cleanup hook so child procs don't leak
 */

import type { McpServerConnection, PendingMcpServer } from "./types.js";
import { loadMcpConfigs } from "./config.js";
import {
  connectToServer,
  registerMcpProcessCleanup,
  clearServerCache,
  refreshGlobalToolRegistry,
} from "./client.js";
import { fetchToolsForConnection } from "./fetchTools.js";
import {
  clearMcpRegistry,
  deleteMcpRegistryEntry,
  getMcpRegistryEntry,
  setMcpRegistryEntry,
} from "./registry.js";
import { mcpSubscriptionManager } from "./subscriptions.js";
import { mcpReconnectManager } from "./reconnect.js";
import { debugLog } from "../../utils/log.js";

export { refreshGlobalToolRegistry };

export interface McpBootstrapResult {
  connections: McpServerConnection[];
  toolCount: number;
  configErrors: string[];
}

/**
 * Asynchronously bring up every configured MCP server WITHOUT blocking
 * the caller longer than necessary.
 */
export async function bootstrapMcp(cwd: string): Promise<McpBootstrapResult> {
  const { servers, errors: configErrors } = await loadMcpConfigs(cwd);
  registerMcpProcessCleanup();
  clearMcpRegistry();

  // Seed `pending` placeholders BEFORE any IO.
  const startedAt = Date.now();
  for (const [name, config] of Object.entries(servers)) {
    const placeholder: PendingMcpServer = { name, type: "pending", config, startedAt };
    setMcpRegistryEntry(name, placeholder, []);
  }
  refreshGlobalToolRegistry();

  // Connect each server in parallel.
  const tasks = Object.entries(servers).map(([name, config]) => connectAndRegister(name, config));
  const settled = await Promise.allSettled(tasks);

  const connections: McpServerConnection[] = [];
  let toolCount = 0;
  for (let i = 0; i < settled.length; i++) {
    const res = settled[i];
    const name = Object.keys(servers)[i];
    if (res.status === "fulfilled") {
      connections.push(res.value.connection);
      toolCount += res.value.toolCount;
    } else {
      const failed = getMcpRegistryEntry(name)?.connection;
      if (failed) connections.push(failed);
    }
  }

  return { connections, toolCount, configErrors };
}

async function connectAndRegister(
  name: string,
  config: PendingMcpServer["config"],
): Promise<{ connection: McpServerConnection; toolCount: number }> {
  const connection = await connectToServer(name, config);
  let tools: Awaited<ReturnType<typeof fetchToolsForConnection>> = [];
  if (connection.type === "connected") {
    try {
      tools = await fetchToolsForConnection(connection);
    } catch (error) {
      debugLog("mcp", `[${name}] tools/list failed after connect: ${(error as Error).message}`);
    }
  }
  setMcpRegistryEntry(name, connection, tools);
  refreshGlobalToolRegistry();
  return { connection, toolCount: tools.length };
}

/**
 * Reconnect a single MCP server. Returns the new connection state. Used by
 * `/mcp reconnect <name>`.
 */
export async function reconnectMcpServer(name: string): Promise<McpServerConnection | null> {
  const entry = getMcpRegistryEntry(name);
  if (!entry) return null;

  mcpReconnectManager.cancel(name);
  await clearServerCache(name, entry.connection.config);
  deleteMcpRegistryEntry(name);
  refreshGlobalToolRegistry();

  const connection = await connectToServer(name, entry.connection.config);
  const tools = connection.type === "connected" ? await fetchToolsForConnection(connection) : [];
  setMcpRegistryEntry(name, connection, tools);
  refreshGlobalToolRegistry();

  if (connection.type === "connected") {
    try {
      await mcpSubscriptionManager.resubscribeAll(name, connection.client);
    } catch (error) {
      debugLog("mcp", `[${name}] Re-subscribing resources failed during manual reconnect: ${(error as Error).message}`);
    }
  }

  return connection;
}
