/**
 * MCP Resource Subscriptions Manager.
 *
 * Tracks active resource subscriptions across connected MCP servers and
 * provides live notification dispatch and automated re-subscription upon
 * server reconnection.
 */

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ResultSchema } from "@modelcontextprotocol/sdk/types.js";
import type { McpResourceEvent, McpResourceSubscription } from "./types.js";
import { debugLog, logWarn } from "../../utils/log.js";

export class McpSubscriptionManager {
  private subscriptions = new Map<string, Map<string, number>>(); // serverName -> (uri -> subscribedAt)
  private updateListeners = new Set<(event: McpResourceEvent) => void>();
  private listChangedListeners = new Set<(event: { serverName: string }) => void>();

  /**
   * Subscribe to a resource URI on a specified MCP server.
   * If a client instance is provided, sends the `resources/subscribe` JSON-RPC request.
   */
  public async subscribe(serverName: string, uri: string, client?: Client): Promise<void> {
    if (client) {
      try {
        await client.request(
          {
            method: "resources/subscribe",
            params: { uri },
          },
          ResultSchema,
        );
      } catch (error) {
        logWarn(
          `Failed to subscribe to resource '${uri}' on server '${serverName}': ${(error as Error).message}`,
        );
        throw error;
      }
    }

    let serverMap = this.subscriptions.get(serverName);
    if (!serverMap) {
      serverMap = new Map();
      this.subscriptions.set(serverName, serverMap);
    }
    serverMap.set(uri, Date.now());
    debugLog("mcp", `[${serverName}] Subscribed to resource: ${uri}`);
  }

  /**
   * Unsubscribe from a resource URI on a specified MCP server.
   * If a client instance is provided, sends the `resources/unsubscribe` JSON-RPC request.
   */
  public async unsubscribe(serverName: string, uri: string, client?: Client): Promise<void> {
    if (client) {
      try {
        await client.request(
          {
            method: "resources/unsubscribe",
            params: { uri },
          },
          ResultSchema,
        );
      } catch (error) {
        logWarn(
          `Failed to unsubscribe from resource '${uri}' on server '${serverName}': ${(error as Error).message}`,
        );
      }
    }

    const serverMap = this.subscriptions.get(serverName);
    if (serverMap) {
      serverMap.delete(uri);
      if (serverMap.size === 0) {
        this.subscriptions.delete(serverName);
      }
    }
    debugLog("mcp", `[${serverName}] Unsubscribed from resource: ${uri}`);
  }

  /**
   * Re-subscribe to all active subscriptions on a server after reconnection.
   */
  public async resubscribeAll(serverName: string, client: Client): Promise<void> {
    const serverMap = this.subscriptions.get(serverName);
    if (!serverMap || serverMap.size === 0) return;

    debugLog(
      "mcp",
      `[${serverName}] Re-subscribing to ${serverMap.size} resource(s) after reconnect`,
    );

    const uris = Array.from(serverMap.keys());
    for (const uri of uris) {
      try {
        await client.request(
          {
            method: "resources/subscribe",
            params: { uri },
          },
          ResultSchema,
        );
        debugLog("mcp", `[${serverName}] Re-subscribed to: ${uri}`);
      } catch (error) {
        logWarn(
          `[${serverName}] Failed to re-subscribe to '${uri}': ${(error as Error).message}`,
        );
      }
    }
  }

  /**
   * Dispatches a resource updated notification event to all registered listeners.
   */
  public notifyUpdated(serverName: string, uri: string): void {
    debugLog("mcp", `[${serverName}] Resource updated event dispatched: ${uri}`);
    const event: McpResourceEvent = { serverName, uri };
    for (const listener of this.updateListeners) {
      try {
        listener(event);
      } catch (error) {
        logWarn(`Error in MCP resource update listener: ${(error as Error).message}`);
      }
    }
  }

  /**
   * Dispatches a resource list changed notification event to all registered listeners.
   */
  public notifyListChanged(serverName: string): void {
    debugLog("mcp", `[${serverName}] Resource list changed event dispatched`);
    const event = { serverName };
    for (const listener of this.listChangedListeners) {
      try {
        listener(event);
      } catch (error) {
        logWarn(`Error in MCP resource list changed listener: ${(error as Error).message}`);
      }
    }
  }

  /**
   * Register a callback for resource update events.
   * Returns an unsubscribe function.
   */
  public getUpdateListenerCount(): number {
    return this.updateListeners.size;
  }

  public onResourceUpdated(listener: (event: McpResourceEvent) => void): () => void {
    this.updateListeners.add(listener);
    return () => {
      this.updateListeners.delete(listener);
    };
  }

  /**
   * Register a callback for resource list changed events.
   * Returns an unsubscribe function.
   */
  public onResourceListChanged(listener: (event: { serverName: string }) => void): () => void {
    this.listChangedListeners.add(listener);
    return () => {
      this.listChangedListeners.delete(listener);
    };
  }

  /**
   * Check if a specific resource is currently subscribed.
   */
  public hasSubscription(serverName: string, uri: string): boolean {
    return this.subscriptions.get(serverName)?.has(uri) ?? false;
  }

  /**
   * Return a list of all active subscriptions, optionally filtered by server name.
   */
  public getSubscriptions(serverName?: string): McpResourceSubscription[] {
    const results: McpResourceSubscription[] = [];
    if (serverName) {
      const serverMap = this.subscriptions.get(serverName);
      if (serverMap) {
        for (const [uri, subscribedAt] of serverMap.entries()) {
          results.push({ serverName, uri, subscribedAt });
        }
      }
    } else {
      for (const [name, serverMap] of this.subscriptions.entries()) {
        for (const [uri, subscribedAt] of serverMap.entries()) {
          results.push({ serverName: name, uri, subscribedAt });
        }
      }
    }
    return results;
  }

  /**
   * Clear all tracked subscriptions for a specific server.
   */
  public clearServer(serverName: string): void {
    this.subscriptions.delete(serverName);
  }

  /**
   * Clear all tracked subscriptions across all servers.
   */
  public clear(): void {
    this.subscriptions.clear();
  }
}

/** Global singleton instance of the subscription manager. */
export const mcpSubscriptionManager = new McpSubscriptionManager();
export const subscriptionManager = mcpSubscriptionManager;
