/**
 * Core type definitions for OpenTelemetry & OpenInference distributed tracing.
 */

export type OpenInferenceSpanKind = "AGENT" | "CHAIN" | "LLM" | "TOOL";

export interface SpanContext {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  traceFlags: number;
}

export type SpanStatusCode = "UNSET" | "OK" | "ERROR";

export interface SpanStatus {
  code: SpanStatusCode;
  message?: string;
}

export interface SpanEvent {
  name: string;
  timestampMs: number;
  attributes?: Record<string, unknown>;
}

export interface SpanRecord {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: OpenInferenceSpanKind;
  startTimeMs: number;
  endTimeMs: number;
  durationMs: number;
  attributes: Record<string, unknown>;
  status: SpanStatus;
  events: SpanEvent[];
}

export interface TelemetrySpan {
  readonly name: string;
  readonly kind: OpenInferenceSpanKind;
  readonly spanContext: SpanContext;
  readonly startTimeMs: number;
  readonly endTimeMs?: number;
  readonly durationMs?: number;
  readonly status: SpanStatus;
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly events: readonly SpanEvent[];

  setAttribute(key: string, value: unknown): this;
  setAttributes(attrs: Record<string, unknown>): this;
  setStatus(status: SpanStatus): this;
  recordException(error: unknown): this;
  addEvent(name: string, attributes?: Record<string, unknown>): this;
  end(endTimeMs?: number): void;
  isRecording(): boolean;
  toSpanRecord(): SpanRecord;
}

export interface SpanExporter {
  readonly name: string;
  export(spans: SpanRecord[]): Promise<void>;
  shutdown(): Promise<void>;
  forceFlush?(): Promise<void>;
}

export interface TelemetryConfig {
  enabled: boolean;
  serviceName: string;
  exporter: "memory" | "console" | "file" | "otlp" | "none";
  otlpEndpoint?: string;
  otlpHeaders?: Record<string, string>;
  traceFilePath?: string;
}
