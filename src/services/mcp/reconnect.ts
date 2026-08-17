/**
 * MCP Auto-Reconnection Engine.
 *
 * Implements an autonomous state machine with exponential backoff and jitter
 * for recovering dropped MCP connections across Stdio, SSE, and HTTP transports.
 */

import type {
  ConnectedMcpServer,
  McpReconnectionPolicy,
  McpServerConnection,
  ReconnectingMcpServer,
  ScopedMcpServerConfig,
} from "./types.js";
import { debugLog, logWarn } from "../../utils/log.js";
import { setMcpRegistryEntry } from "./registry.js";
import { fetchToolsForConnection } from "./fetchTools.js";
import { mcpSubscriptionManager } from "./subscriptions.js";

const DEFAULT_RECONNECTION_POLICY: Required<McpReconnectionPolicy> = {
  initialDelayMs: 1000,
  maxDelayMs: 30000,
  backoffMultiplier: 2.0,
  maxRetries: 5,
  jitter: 0.2,
  autoReconnect: true,
};

/**
 * Calculates exponential backoff delay with uniform random jitter:
 *   Delay = min(maxDelayMs, initialDelayMs * (multiplier ^ (attempt - 1))) * (1 +/- jitter)
 */
export function calculateBackoffDelay(
  attempt: number,
  policy?: McpReconnectionPolicy,
  rng: () => number = Math.random,
): number {
  const initialDelay = policy?.initialDelayMs ?? DEFAULT_RECONNECTION_POLICY.initialDelayMs;
  const maxDelay = policy?.maxDelayMs ?? DEFAULT_RECONNECTION_POLICY.maxDelayMs;
  const multiplier = policy?.backoffMultiplier ?? DEFAULT_RECONNECTION_POLICY.backoffMultiplier;
  const jitter = policy?.jitter ?? DEFAULT_RECONNECTION_POLICY.jitter;

  const expIndex = Math.max(0, attempt - 1);
  const unjittered = Math.min(maxDelay, initialDelay * Math.pow(multiplier, expIndex));
  const jitterFactor = 1 + (rng() * 2 - 1) * jitter;
  return Math.max(0, Math.round(unjittered * jitterFactor));
}

export interface ReconnectSession {
  serverName: string;
  config: ScopedMcpServerConfig;
  attempt: number;
  maxAttempts: number;
  timer?: NodeJS.Timeout;
  isExecuting: boolean;
  policy: Required<McpReconnectionPolicy>;
  lastError: string;
  reconnectPromise?: Promise<McpServerConnection>;
}

export class McpReconnectManager {
  private sessions = new Map<string, ReconnectSession>();
  private defaultPolicy: Required<McpReconnectionPolicy> = { ...DEFAULT_RECONNECTION_POLICY };
  private serverPolicies = new Map<string, McpReconnectionPolicy>();
  private refreshToolsCallback?: () => void;
  private connectFn?: (name: string, config: ScopedMcpServerConfig) => Promise<McpServerConnection>;
  private cleanupFn?: (
    name: string,
    config: ScopedMcpServerConfig,
    preserveReconnectSession?: boolean,
  ) => Promise<void>;

  public setConnectFunctions(
    connectFn: (name: string, config: ScopedMcpServerConfig) => Promise<McpServerConnection>,
    cleanupFn: (
      name: string,
      config: ScopedMcpServerConfig,
      preserveReconnectSession?: boolean,
    ) => Promise<void>,
    refreshToolsCallback?: () => void,
  ): void {
    this.connectFn = connectFn;
    this.cleanupFn = cleanupFn;
    this.refreshToolsCallback = refreshToolsCallback;
  }

  public setPolicy(serverName: string, policy: McpReconnectionPolicy): void {
    this.serverPolicies.set(serverName, policy);
  }

  public setDefaultPolicy(policy: Partial<McpReconnectionPolicy>): void {
    this.defaultPolicy = { ...this.defaultPolicy, ...policy };
  }

  public getPolicy(serverName: string): Required<McpReconnectionPolicy> {
    const override = this.serverPolicies.get(serverName);
    return { ...this.defaultPolicy, ...(override ?? {}) };
  }

  public isReconnecting(serverName: string): boolean {
    return this.sessions.has(serverName);
  }

  public getSession(serverName: string): ReconnectSession | undefined {
    return this.sessions.get(serverName);
  }

  /**
   * Cancels any in-flight auto-reconnect timer or session for a server.
   */
  public cancel(serverName: string): void {
    const session = this.sessions.get(serverName);
    if (session) {
      if (session.timer) {
        clearTimeout(session.timer);
        session.timer = undefined;
      }
      this.sessions.delete(serverName);
      debugLog("mcp", `[${serverName}] Auto-reconnect session cancelled`);
    }
  }

  /**
   * Cancels all active auto-reconnect sessions across all servers.
   */
  public cancelAll(): void {
    for (const serverName of Array.from(this.sessions.keys())) {
      this.cancel(serverName);
    }
  }

  /**
   * Schedules or advances an auto-reconnection attempt with exponential backoff.
   */
  public async scheduleReconnect(
    serverName: string,
    config: ScopedMcpServerConfig,
    lastError: string = "Connection dropped unexpectedly",
  ): Promise<McpServerConnection> {
    const policy = this.getPolicy(serverName);
    if (!policy.autoReconnect) {
      debugLog("mcp", `[${serverName}] Auto-reconnect disabled by policy`);
      return {
        name: serverName,
        type: "failed",
        config,
        error: lastError,
      };
    }

    let session = this.sessions.get(serverName);
    if (!session) {
      session = {
        serverName,
        config,
        attempt: 1,
        maxAttempts: policy.maxRetries,
        isExecuting: false,
        policy,
        lastError,
      };
      this.sessions.set(serverName, session);
    } else {
      if (session.isExecuting) {
        debugLog("mcp", `[${serverName}] Reconnection already in progress`);
        return (
          session.reconnectPromise ??
          Promise.resolve({
            name: serverName,
            type: "failed",
            config,
            error: lastError,
          })
        );
      }
      session.attempt++;
      session.lastError = lastError;
    }

    if (session.attempt > session.maxAttempts) {
      const exhaustedError = `Auto-reconnection failed after ${session.maxAttempts} attempt(s): ${lastError}`;
      logWarn(`MCP server '${serverName}' ${exhaustedError}`);
      this.cancel(serverName);
      const failedConn: McpServerConnection = {
        name: serverName,
        type: "failed",
        config,
        error: exhaustedError,
      };
      setMcpRegistryEntry(serverName, failedConn, []);
      if (this.refreshToolsCallback) this.refreshToolsCallback();
      return failedConn;
    }

    const delayMs = calculateBackoffDelay(session.attempt, policy);
    const nextRetryAt = Date.now() + delayMs;

    const reconnectingState: ReconnectingMcpServer = {
      name: serverName,
      type: "reconnecting",
      config,
      attempt: session.attempt,
      maxAttempts: session.maxAttempts,
      nextRetryAt,
      lastError,
    };

    setMcpRegistryEntry(serverName, reconnectingState, []);
    if (this.refreshToolsCallback) this.refreshToolsCallback();

    debugLog(
      "mcp",
      `[${serverName}] Scheduling auto-reconnect attempt ${session.attempt}/${session.maxAttempts} in ${delayMs}ms`,
    );

    const executeReconnect = async (): Promise<McpServerConnection> => {
      const activeSession = this.sessions.get(serverName);
      if (!activeSession) {
        return {
          name: serverName,
          type: "failed",
          config,
          error: "Reconnection cancelled",
        };
      }

      activeSession.isExecuting = true;

      // 1. Clean up stale state & process handles before reconnecting
      if (this.cleanupFn) {
        try {
          await this.cleanupFn(serverName, config, true);
        } catch (cleanupErr) {
          debugLog(
            "mcp",
            `[${serverName}] Pre-reconnect cleanup error: ${(cleanupErr as Error).message}`,
          );
        }
      }

      // 2. Connect
      if (!this.connectFn) {
        throw new Error("McpReconnectManager: connect function not configured");
      }

      debugLog(
        "mcp",
        `[${serverName}] Executing reconnection attempt ${activeSession.attempt}...`,
      );
      let connection: McpServerConnection;
      try {
        connection = await this.connectFn(serverName, config);
      } catch (err) {
        connection = {
          name: serverName,
          type: "failed",
          config,
          error: (err as Error).message,
        };
      }

      activeSession.isExecuting = false;

      // 3. Handle connection outcome
      if (connection.type === "connected") {
        debugLog(
          "mcp",
          `[${serverName}] Auto-reconnect SUCCEEDED on attempt ${activeSession.attempt}`,
        );
        this.sessions.delete(serverName);

        // Fetch tools for newly connected server
        let tools: Awaited<ReturnType<typeof fetchToolsForConnection>> = [];
        try {
          tools = await fetchToolsForConnection(connection as ConnectedMcpServer);
        } catch (toolErr) {
          debugLog(
            "mcp",
            `[${serverName}] Post-reconnect fetch tools error: ${(toolErr as Error).message}`,
          );
        }

        setMcpRegistryEntry(serverName, connection, tools);
        if (this.refreshToolsCallback) this.refreshToolsCallback();

        // Re-subscribe tracked resource URIs
        try {
          await mcpSubscriptionManager.resubscribeAll(
            serverName,
            (connection as ConnectedMcpServer).client,
          );
        } catch (subErr) {
          debugLog(
            "mcp",
            `[${serverName}] Resource resubscribe error: ${(subErr as Error).message}`,
          );
        }

        return connection;
      }

      // Failed this attempt — schedule next attempt if available
      const errText =
        "error" in connection
          ? connection.error
          : "lastError" in connection
            ? connection.lastError
            : "Connection failed";
      debugLog(
        "mcp",
        `[${serverName}] Auto-reconnect attempt ${activeSession.attempt} failed: ${errText}`,
      );
      return this.scheduleReconnect(serverName, config, errText);
    };

    session.reconnectPromise = new Promise<McpServerConnection>((resolve) => {
      session!.timer = setTimeout(() => {
        session!.timer = undefined;
        resolve(executeReconnect());
      }, delayMs);
    });

    return session.reconnectPromise;
  }
}

/** Global singleton instance of the reconnect manager. */
export const mcpReconnectManager = new McpReconnectManager();
