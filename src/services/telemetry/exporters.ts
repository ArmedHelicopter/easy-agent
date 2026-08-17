/**
 * Multi-target Span Exporters for OpenTelemetry / OpenInference distributed tracing.
 */

import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";
import type { SpanExporter, SpanRecord } from "./types.js";

/**
 * In-Memory Span Exporter, primarily used for testing and in-process inspection.
 */
export class InMemorySpanExporter implements SpanExporter {
  public readonly name = "InMemorySpanExporter";
  private _spans: SpanRecord[] = [];
  private _isShutdown = false;

  public async export(spans: SpanRecord[]): Promise<void> {
    if (this._isShutdown) return;
    this._spans.push(...spans);
  }

  public getFinishedSpans(): SpanRecord[] {
    return [...this._spans];
  }

  public clear(): void {
    this._spans = [];
  }

  public reset(): void {
    this._spans = [];
    this._isShutdown = false;
  }

  public async shutdown(): Promise<void> {
    this._isShutdown = true;
  }

  public async forceFlush(): Promise<void> {
    // No-op for in-memory buffer
  }
}

/**
 * Console Span Exporter for terminal output / debugging.
 */
export class ConsoleSpanExporter implements SpanExporter {
  public readonly name = "ConsoleSpanExporter";
  private _format: "pretty" | "jsonl";
  private _isShutdown = false;

  constructor(options?: { format?: "pretty" | "jsonl" }) {
    this._format = options?.format ?? "jsonl";
  }

  public async export(spans: SpanRecord[]): Promise<void> {
    if (this._isShutdown) return;
    for (const span of spans) {
      if (this._format === "jsonl") {
        console.log(JSON.stringify(span));
      } else {
        console.log(
          `[TRACE] ${span.kind} "${span.name}" (${span.durationMs}ms) status=${span.status.code} traceId=${span.traceId} spanId=${span.spanId}`,
        );
      }
    }
  }

  public async shutdown(): Promise<void> {
    this._isShutdown = true;
  }

  public async forceFlush(): Promise<void> {
    // No-op for console
  }
}

/**
 * JSONL File Span Exporter, persisting traces to disk.
 */
export class JsonlFileSpanExporter implements SpanExporter {
  public readonly name = "JsonlFileSpanExporter";
  private _filePath: string;
  private _isShutdown = false;

  constructor(filePath?: string) {
    if (filePath) {
      this._filePath = path.resolve(filePath);
    } else {
      const home = os.homedir();
      this._filePath = path.join(home, ".easy-agent", "traces", "trace.jsonl");
    }
  }

  public getFilePath(): string {
    return this._filePath;
  }

  public async export(spans: SpanRecord[]): Promise<void> {
    if (this._isShutdown || spans.length === 0) return;
    try {
      await fs.mkdir(path.dirname(this._filePath), { recursive: true });
      const lines = spans.map((s) => JSON.stringify(s) + "\n").join("");
      await fs.appendFile(this._filePath, lines, "utf-8");
    } catch {
      // Non-fatal trace export failure
    }
  }

  public async shutdown(): Promise<void> {
    this._isShutdown = true;
  }

  public async forceFlush(): Promise<void> {
    // No-op for direct file append
  }
}

/**
 * OTLP / HTTP JSON Span Exporter, forwarding spans to OpenTelemetry collectors, Jaeger, Phoenix, etc.
 */
export class OtlpHttpSpanExporter implements SpanExporter {
  public readonly name = "OtlpHttpSpanExporter";
  private _endpoint: string;
  private _headers: Record<string, string>;
  private _timeoutMs: number;
  private _isShutdown = false;

  constructor(options?: {
    endpoint?: string;
    headers?: Record<string, string>;
    timeoutMs?: number;
  }) {
    this._endpoint =
      options?.endpoint ??
      process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT ??
      process.env.OTEL_EXPORTER_OTLP_ENDPOINT ??
      "http://localhost:4318/v1/traces";
    this._headers = {
      "Content-Type": "application/json",
      ...(options?.headers ?? {}),
    };
    this._timeoutMs = options?.timeoutMs ?? 5000;
  }

  public getEndpoint(): string {
    return this._endpoint;
  }

  private _convertAttributeValue(val: unknown): Record<string, unknown> {
    if (typeof val === "string") return { stringValue: val };
    if (typeof val === "boolean") return { boolValue: val };
    if (typeof val === "number") {
      return Number.isInteger(val) ? { intValue: String(val) } : { doubleValue: val };
    }
    if (Array.isArray(val)) {
      return {
        arrayValue: {
          values: val.map((v) => this._convertAttributeValue(v)),
        },
      };
    }
    if (val && typeof val === "object") {
      return { stringValue: JSON.stringify(val) };
    }
    return { stringValue: String(val) };
  }

  private _buildOtlpPayload(spans: SpanRecord[]): Record<string, unknown> {
    const otlpSpans = spans.map((span) => {
      const attributes = Object.entries(span.attributes).map(([key, value]) => ({
        key,
        value: this._convertAttributeValue(value),
      }));

      // Convert ms to unix nano timestamp strings for OTLP
      const startTimeUnixNano = String(BigInt(span.startTimeMs) * 1_000_000n);
      const endTimeUnixNano = String(BigInt(span.endTimeMs) * 1_000_000n);

      return {
        traceId: span.traceId,
        spanId: span.spanId,
        ...(span.parentSpanId ? { parentSpanId: span.parentSpanId } : {}),
        name: span.name,
        kind: 1, // SPAN_KIND_INTERNAL
        startTimeUnixNano,
        endTimeUnixNano,
        attributes,
        status: {
          code: span.status.code === "OK" ? 1 : span.status.code === "ERROR" ? 2 : 0,
          ...(span.status.message ? { message: span.status.message } : {}),
        },
        events: span.events.map((e) => ({
          name: e.name,
          timeUnixNano: String(BigInt(e.timestampMs) * 1_000_000n),
          attributes: e.attributes
            ? Object.entries(e.attributes).map(([k, v]) => ({
                key: k,
                value: this._convertAttributeValue(v),
              }))
            : [],
        })),
      };
    });

    return {
      resourceSpans: [
        {
          resource: {
            attributes: [
              {
                key: "service.name",
                value: { stringValue: "easy-agent" },
              },
            ],
          },
          scopeSpans: [
            {
              scope: {
                name: "easy-agent.telemetry",
                version: "0.1.0",
              },
              spans: otlpSpans,
            },
          ],
        },
      ],
    };
  }

  public async export(spans: SpanRecord[]): Promise<void> {
    if (this._isShutdown || spans.length === 0) return;

    const payload = this._buildOtlpPayload(spans);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this._timeoutMs);

    try {
      await fetch(this._endpoint, {
        method: "POST",
        headers: this._headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch {
      // Non-fatal telemetry export failure
    } finally {
      clearTimeout(timer);
    }
  }

  public async shutdown(): Promise<void> {
    this._isShutdown = true;
  }

  public async forceFlush(): Promise<void> {
    // No-op
  }
}
