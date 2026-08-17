/**
 * Telemetry subsystem entrypoint and high-level tracing instrumentation API.
 */

import { TelemetryTracer } from "./tracer.js";
import type {
  SpanExporter,
  TelemetryConfig,
  TelemetrySpan,
} from "./types.js";
import {
  SemanticAttributes,
  formatInvocationParameters,
  formatToolOutput,
  formatToolParameters,
} from "./conventions.js";
import {
  ConsoleSpanExporter,
  InMemorySpanExporter,
  JsonlFileSpanExporter,
  OtlpHttpSpanExporter,
} from "./exporters.js";

export * from "./types.js";
export * from "./conventions.js";
export * from "./span.js";
export * from "./tracer.js";
export * from "./exporters.js";

let globalTracer: TelemetryTracer | null = null;

export function getTracer(): TelemetryTracer {
  if (!globalTracer) {
    globalTracer = new TelemetryTracer({ enabled: true });
  }
  return globalTracer;
}

export function setTracer(tracer: TelemetryTracer): void {
  globalTracer = tracer;
}

export function resetTracer(): void {
  if (globalTracer) {
    void globalTracer.shutdown();
  }
  globalTracer = new TelemetryTracer({ enabled: true });
}

export function initTelemetry(config?: Partial<TelemetryConfig>): TelemetryTracer {
  const enabled = config?.enabled ?? true;
  const exporters: SpanExporter[] = [];

  if (config?.exporter === "memory") {
    exporters.push(new InMemorySpanExporter());
  } else if (config?.exporter === "console") {
    exporters.push(new ConsoleSpanExporter());
  } else if (config?.exporter === "file") {
    exporters.push(new JsonlFileSpanExporter(config.traceFilePath));
  } else if (config?.exporter === "otlp") {
    exporters.push(
      new OtlpHttpSpanExporter({
        endpoint: config.otlpEndpoint,
        headers: config.otlpHeaders,
      }),
    );
  }

  const tracer = new TelemetryTracer({ enabled, exporters });
  setTracer(tracer);
  return tracer;
}

export async function traceTurn<T>(
  params: {
    sessionId?: string;
    turnIndex?: number;
    agentName?: string;
    model?: string;
    attributes?: Record<string, unknown>;
  },
  fn: (span: TelemetrySpan) => Promise<T>,
): Promise<T> {
  const tracer = getTracer();
  const attributes: Record<string, unknown> = {
    [SemanticAttributes.OPENINFERENCE_SPAN_KIND]: "CHAIN",
    ...(params.sessionId ? { [SemanticAttributes.SESSION_ID]: params.sessionId } : {}),
    ...(params.turnIndex !== undefined ? { [SemanticAttributes.TURN_INDEX]: params.turnIndex } : {}),
    ...(params.agentName ? { [SemanticAttributes.AGENT_NAME]: params.agentName } : {}),
    ...(params.model ? { [SemanticAttributes.AGENT_MODEL]: params.model } : {}),
    ...(params.attributes ?? {}),
  };

  const spanName = params.turnIndex !== undefined
    ? `turn-${params.turnIndex}`
    : `turn-${params.agentName ?? "agent"}`;

  const span = tracer.startSpan(spanName, "CHAIN", attributes);
  return tracer.withSpan(span, fn);
}

export async function traceTool<T>(
  params: {
    toolName: string;
    description?: string;
    parameters?: unknown;
    attributes?: Record<string, unknown>;
  },
  fn: (span: TelemetrySpan) => Promise<T>,
): Promise<T> {
  const tracer = getTracer();
  const attributes: Record<string, unknown> = {
    [SemanticAttributes.OPENINFERENCE_SPAN_KIND]: "TOOL",
    [SemanticAttributes.TOOL_NAME]: params.toolName,
    ...(params.description ? { [SemanticAttributes.TOOL_DESCRIPTION]: params.description } : {}),
    [SemanticAttributes.TOOL_PARAMETERS]: formatToolParameters(params.parameters),
    ...(params.attributes ?? {}),
  };

  const span = tracer.startSpan(`tool.${params.toolName}`, "TOOL", attributes);
  return tracer.withSpan(span, async (s) => {
    try {
      const result = await fn(s);
      if (result && typeof result === "object") {
        const res = result as { content?: unknown; isError?: boolean };
        if (res.content !== undefined) {
          s.setAttribute(SemanticAttributes.TOOL_OUTPUT, formatToolOutput(res.content));
        }
        if (res.isError !== undefined) {
          s.setAttribute(SemanticAttributes.TOOL_IS_ERROR, res.isError);
          if (res.isError) {
            s.setStatus({ code: "ERROR", message: String(res.content ?? "Tool returned error") });
          }
        }
      }
      return result;
    } catch (err) {
      s.setAttribute(SemanticAttributes.TOOL_IS_ERROR, true);
      throw err;
    }
  });
}

export async function traceLLM<T>(
  params: {
    model: string;
    provider?: string;
    invocationParams?: Record<string, unknown>;
    messages?: unknown;
    attributes?: Record<string, unknown>;
  },
  fn: (span: TelemetrySpan) => Promise<T>,
): Promise<T> {
  const tracer = getTracer();
  const attributes: Record<string, unknown> = {
    [SemanticAttributes.OPENINFERENCE_SPAN_KIND]: "LLM",
    [SemanticAttributes.LLM_MODEL_NAME]: params.model,
    ...(params.provider ? { [SemanticAttributes.LLM_PROVIDER_NAME]: params.provider } : {}),
    ...(params.invocationParams
      ? { [SemanticAttributes.LLM_INVOCATION_PARAMETERS]: formatInvocationParameters(params.invocationParams) }
      : {}),
    ...(params.messages
      ? { [SemanticAttributes.LLM_INPUT_MESSAGES]: JSON.stringify(params.messages) }
      : {}),
    ...(params.attributes ?? {}),
  };

  const span = tracer.startSpan(`llm.${params.provider ?? "request"}`, "LLM", attributes);
  return tracer.withSpan(span, fn);
}

export async function traceSubagent<T>(
  params: {
    subagentId: string;
    subagentType: string;
    teamName?: string;
    teammateName?: string;
    isolation?: string;
    attributes?: Record<string, unknown>;
  },
  fn: (span: TelemetrySpan) => Promise<T>,
): Promise<T> {
  const tracer = getTracer();
  const attributes: Record<string, unknown> = {
    [SemanticAttributes.OPENINFERENCE_SPAN_KIND]: "AGENT",
    [SemanticAttributes.SUBAGENT_ID]: params.subagentId,
    [SemanticAttributes.SUBAGENT_TYPE]: params.subagentType,
    ...(params.teamName ? { [SemanticAttributes.TEAM_NAME]: params.teamName } : {}),
    ...(params.teammateName ? { [SemanticAttributes.TEAMMATE_NAME]: params.teammateName } : {}),
    ...(params.isolation ? { [SemanticAttributes.AGENT_ISOLATION]: params.isolation } : {}),
    ...(params.attributes ?? {}),
  };

  const span = tracer.startSpan(`agent.${params.subagentType}`, "AGENT", attributes);
  return tracer.withSpan(span, fn);
}
