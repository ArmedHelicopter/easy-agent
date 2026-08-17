/**
 * In-memory registry of MCP server connections + their tools.
 *
 * The `/mcp` slash command reads this to render its status panel without
 * having to re-discover servers. Updated by bootstrapMcp() at startup,
 * by live notification handlers, and by `/mcp reconnect` afterwards.
 */

import type { McpServerConnection } from "../../types/mcp.js";
import type { ExtendedMcpServerConnection } from "./types.js";
import type { Tool } from "../../tools/Tool.js";
import { logWarn } from "../../utils/log.js";

export interface McpRegistryEntry {
  connection: ExtendedMcpServerConnection;
  tools: Tool[];
}

const entries = new Map<string, McpRegistryEntry>();
const changeListeners = new Set<() => void>();

function notifyRegistryChange(): void {
  for (const listener of changeListeners) {
    try {
      listener();
    } catch (error) {
      logWarn(`Error in MCP registry change listener: ${(error as Error).message}`);
    }
  }
}

export function setMcpRegistryEntry(
  name: string,
  connection: ExtendedMcpServerConnection | McpServerConnection,
  tools: Tool[],
): void {
  entries.set(name, { connection: connection as ExtendedMcpServerConnection, tools });
  notifyRegistryChange();
}

export function deleteMcpRegistryEntry(name: string): void {
  if (entries.delete(name)) {
    notifyRegistryChange();
  }
}

export function getMcpRegistry(): McpRegistryEntry[] {
  return Array.from(entries.values());
}

export function getMcpRegistryEntry(name: string): McpRegistryEntry | undefined {
  return entries.get(name);
}

export function clearMcpRegistry(): void {
  entries.clear();
  notifyRegistryChange();
}

/**
 * Register a listener invoked whenever the MCP registry entries change.
 * Returns an unsubscribe callback.
 */
export function onRegistryChange(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}
