/**
 * MCP Transports — Stdio, SSE (Server-Sent Events), and Streamable HTTP.
 *
 * Implements client transports conforming to the Model Context Protocol specification:
 * - SSE: Full dual-channel SSE transport (GET event stream + POST JSON-RPC).
 * - HTTP: Streamable HTTP transport with header forwarding.
 * - Stdio: Subprocess transport with process escalation cleanup and stderr buffering.
 */

import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type {
  McpHTTPServerConfig,
  McpSSEServerConfig,
  McpStdioServerConfig,
  ScopedMcpServerConfig,
} from "./types.js";
import { debugLog } from "../../utils/log.js";
import { killProcessTree } from "../../utils/processTree.js";

const DEFAULT_USER_AGENT = "easy-agent/0.1.0";

/** Bundled transport with diagnostics, stderr collection, and cleanup hooks. */
export interface TransportBundle {
  transport: Transport;
  /** Diagnostic string describing the transport configuration. */
  describe: string;
  /** Buffered stderr tail for stdio transports (empty for remote transports). */
  collectStderrTail: () => string;
  /** Transport-specific pre-cleanup run before client.close(). */
  preCleanup: () => Promise<void>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Stdio cleanup escalation: SIGINT (100ms) → SIGTERM (400ms) → SIGKILL.
 */
export async function escalatedKill(name: string, pid: number | undefined): Promise<void> {
  if (!pid) return;

  if (process.platform === "win32") {
    debugLog("mcp", `[${name}] Terminating Windows process tree for pid ${pid}`);
    await killProcessTree(pid);
    return;
  }

  const aliveCheck = (): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  try {
    process.kill(pid, "SIGINT");
  } catch (error) {
    debugLog("mcp", `[${name}] SIGINT failed: ${(error as Error).message}`);
    return;
  }
  await sleep(100);
  if (!aliveCheck()) return;

  debugLog("mcp", `[${name}] SIGINT didn't exit; sending SIGTERM`);
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    return;
  }
  await sleep(400);
  if (!aliveCheck()) return;

  debugLog("mcp", `[${name}] SIGTERM didn't exit; sending SIGKILL`);
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    /* already dead */
  }
}

/**
 * Creates an SSE Client Transport.
 * Supports both function signatures:
 *   - `createSseTransport(url: string | URL, headers?: Record<string, string>)`
 *   - `createSseTransport(config: McpSSEServerConfig)`
 */
export function createSseTransport(
  urlOrConfig: string | URL | (McpSSEServerConfig & { scope?: string }),
  customHeaders?: Record<string, string>,
): SSEClientTransport {
  let targetUrl: URL;
  let headersMap: Record<string, string> = {};

  if (typeof urlOrConfig === "string" || urlOrConfig instanceof URL) {
    targetUrl = typeof urlOrConfig === "string" ? new URL(urlOrConfig) : urlOrConfig;
    headersMap = customHeaders ?? {};
  } else {
    targetUrl = new URL(urlOrConfig.url);
    headersMap = { ...(urlOrConfig.headers ?? {}), ...(customHeaders ?? {}) };
  }

  const mergedHeaders: Record<string, string> = {
    "User-Agent": DEFAULT_USER_AGENT,
    ...headersMap,
  };

  return new SSEClientTransport(targetUrl, {
    requestInit: {
      headers: mergedHeaders,
    },
  });
}

/**
 * Creates a Streamable HTTP Client Transport.
 * Supports both function signatures:
 *   - `createHttpTransport(url: string | URL, headers?: Record<string, string>)`
 *   - `createHttpTransport(config: McpHTTPServerConfig)`
 */
export function createHttpTransport(
  urlOrConfig: string | URL | (McpHTTPServerConfig & { scope?: string }),
  customHeaders?: Record<string, string>,
): StreamableHTTPClientTransport {
  let targetUrl: URL;
  let headersMap: Record<string, string> = {};

  if (typeof urlOrConfig === "string" || urlOrConfig instanceof URL) {
    targetUrl = typeof urlOrConfig === "string" ? new URL(urlOrConfig) : urlOrConfig;
    headersMap = customHeaders ?? {};
  } else {
    targetUrl = new URL(urlOrConfig.url);
    headersMap = { ...(urlOrConfig.headers ?? {}), ...(customHeaders ?? {}) };
  }

  const mergedHeaders: Record<string, string> = {
    "User-Agent": DEFAULT_USER_AGENT,
    ...headersMap,
  };

  return new StreamableHTTPClientTransport(targetUrl, {
    requestInit: {
      headers: mergedHeaders,
    },
  });
}

/**
 * Creates a Stdio Client Transport for local subprocess execution.
 */
export function createStdioTransport(
  name: string,
  config: McpStdioServerConfig & { scope?: string },
): TransportBundle {
  const transport = new StdioClientTransport({
    command: config.command,
    args: config.args ?? [],
    env: {
      ...(process.env as Record<string, string>),
      ...(config.env ?? {}),
    },
    stderr: "pipe",
  });

  let stderrBuf = "";
  if (transport.stderr) {
    transport.stderr.on("data", (chunk: Buffer) => {
      if (stderrBuf.length < 64 * 1024) {
        stderrBuf += chunk.toString();
      }
    });
  }

  return {
    transport,
    describe: `stdio: ${config.command} ${(config.args ?? []).join(" ")}`.trim(),
    collectStderrTail: () => stderrBuf,
    preCleanup: async () => {
      const rawTransport = transport as unknown as {
        serverProcess?: { pid?: number };
        _process?: { pid?: number };
        process?: { pid?: number };
        pid?: number;
      };
      const pid =
        rawTransport.serverProcess?.pid ??
        rawTransport._process?.pid ??
        rawTransport.process?.pid ??
        rawTransport.pid;
      await escalatedKill(name, pid);
    },
  };
}

/**
 * Creates a complete TransportBundle from an MCP server configuration.
 */
export function createTransportBundle(
  name: string,
  config: ScopedMcpServerConfig,
): TransportBundle {
  if (config.type === "http") {
    const transport = createHttpTransport(config);
    return {
      transport,
      describe: `http: ${config.url}`,
      collectStderrTail: () => "",
      preCleanup: async () => {
        /* Remote transport: client.close() terminates */
      },
    };
  }

  if (config.type === "sse") {
    const transport = createSseTransport(config);
    return {
      transport,
      describe: `sse: ${config.url}`,
      collectStderrTail: () => "",
      preCleanup: async () => {
        /* Remote transport: client.close() terminates */
      },
    };
  }

  return createStdioTransport(name, config);
}
