/**
 * MCP Extended Types — Transports, Reconnection & Subscriptions.
 */

import type {
  ConnectedMcpServer,
  DisabledMcpServer,
  FailedMcpServer,
  McpHTTPServerConfig,
  McpJsonConfig,
  McpSSEServerConfig,
  McpServerConfig,
  McpStdioServerConfig,
  PendingMcpServer,
  ScopedMcpServerConfig,
} from "../../types/mcp.js";

export type {
  ConnectedMcpServer,
  DisabledMcpServer,
  FailedMcpServer,
  McpHTTPServerConfig,
  McpJsonConfig,
  McpSSEServerConfig,
  McpServerConfig,
  McpStdioServerConfig,
  PendingMcpServer,
  ScopedMcpServerConfig,
};

/** Reconnection policy options for exponential backoff with jitter. */
export interface McpReconnectionPolicy {
  /** Initial delay before the first reconnection attempt in ms (default: 1000). */
  initialDelayMs?: number;
  /** Maximum delay cap between reconnection attempts in ms (default: 30000). */
  maxDelayMs?: number;
  /** Multiplier for each subsequent retry (default: 2.0). */
  backoffMultiplier?: number;
  /** Maximum number of retry attempts before marking server failed (default: 5). */
  maxRetries?: number;
  /** Uniform random jitter ratio e.g. 0.2 for +/-20% (default: 0.2). */
  jitter?: number;
  /** Whether auto-reconnection on dropped connections is enabled (default: true). */
  autoReconnect?: boolean;
}

/** Represents an MCP server currently undergoing auto-reconnection backoff. */
export interface ReconnectingMcpServer {
  name: string;
  type: "reconnecting";
  config: ScopedMcpServerConfig;
  attempt: number;
  maxAttempts: number;
  nextRetryAt: number;
  lastError: string;
}

/** Extended union of all MCP server connection states. */
export type McpServerConnection =
  | ConnectedMcpServer
  | FailedMcpServer
  | DisabledMcpServer
  | PendingMcpServer
  | ReconnectingMcpServer;

export type ExtendedMcpServerConnection = McpServerConnection;

/** Dynamic resource subscription descriptor. */
export interface McpResourceSubscription {
  serverName: string;
  uri: string;
  subscribedAt: number;
}

/** Subscription event payload. */
export interface McpResourceEvent {
  serverName: string;
  uri: string;
}

/** Tool list changed event payload. */
export interface McpToolListChangedEvent {
  serverName: string;
}
