/**
 * TelemetrySpan implementation conforming to OpenInference and OpenTelemetry standards.
 */

import * as crypto from "node:crypto";
import type {
  OpenInferenceSpanKind,
  SpanContext,
  SpanEvent,
  SpanRecord,
  SpanStatus,
  TelemetrySpan,
} from "./types.js";
import { SemanticAttributes } from "./conventions.js";

export function generateTraceId(): string {
  return crypto.randomBytes(16).toString("hex");
}

export function generateSpanId(): string {
  return crypto.randomBytes(8).toString("hex");
}

export interface SpanInitOptions {
  name: string;
  kind?: OpenInferenceSpanKind;
  parentContext?: SpanContext;
  attributes?: Record<string, unknown>;
  startTimeMs?: number;
  onEnd?: (span: TelemetrySpan) => void;
}

export class TelemetrySpanImpl implements TelemetrySpan {
  public readonly name: string;
  public readonly kind: OpenInferenceSpanKind;
  public readonly spanContext: SpanContext;
  public readonly startTimeMs: number;
  private _endTimeMs?: number;
  private _status: SpanStatus = { code: "UNSET" };
  private _attributes: Record<string, unknown> = {};
  private _events: SpanEvent[] = [];
  private _recording = true;
  private _onEnd?: (span: TelemetrySpan) => void;

  constructor(options: SpanInitOptions) {
    this.name = options.name;
    this.kind = options.kind ?? "CHAIN";
    this.startTimeMs = options.startTimeMs ?? Date.now();
    this._onEnd = options.onEnd;

    const parent = options.parentContext;
    this.spanContext = {
      traceId: parent?.traceId ?? generateTraceId(),
      spanId: generateSpanId(),
      ...(parent?.spanId ? { parentSpanId: parent.spanId } : {}),
      traceFlags: parent?.traceFlags ?? 1,
    };

    this._attributes[SemanticAttributes.OPENINFERENCE_SPAN_KIND] = this.kind;
    if (options.attributes) {
      Object.assign(this._attributes, options.attributes);
    }
  }

  public get endTimeMs(): number | undefined {
    return this._endTimeMs;
  }

  public get durationMs(): number | undefined {
    if (this._endTimeMs === undefined) {
      return undefined;
    }
    return Math.max(0, this._endTimeMs - this.startTimeMs);
  }

  public get status(): SpanStatus {
    return { ...this._status };
  }

  public get attributes(): Readonly<Record<string, unknown>> {
    return this._attributes;
  }

  public get events(): readonly SpanEvent[] {
    return this._events;
  }

  public setAttribute(key: string, value: unknown): this {
    if (!this._recording) return this;
    if (value !== undefined) {
      this._attributes[key] = value;
    }
    return this;
  }

  public setAttributes(attrs: Record<string, unknown>): this {
    if (!this._recording) return this;
    for (const [key, value] of Object.entries(attrs)) {
      if (value !== undefined) {
        this._attributes[key] = value;
      }
    }
    return this;
  }

  public setStatus(status: SpanStatus): this {
    if (!this._recording) return this;
    this._status = { ...status };
    return this;
  }

  public recordException(error: unknown): this {
    if (!this._recording) return this;
    const err = error instanceof Error ? error : new Error(String(error));
    this.setStatus({ code: "ERROR", message: err.message });
    this.setAttribute(SemanticAttributes.ERROR_TYPE, err.name || "Error");
    this.setAttribute(SemanticAttributes.ERROR_MESSAGE, err.message);
    if (err.stack) {
      this.setAttribute(SemanticAttributes.ERROR_STACK, err.stack);
    }
    this.addEvent("exception", {
      "exception.type": err.name || "Error",
      "exception.message": err.message,
      ...(err.stack ? { "exception.stacktrace": err.stack } : {}),
    });
    return this;
  }

  public addEvent(name: string, attributes?: Record<string, unknown>): this {
    if (!this._recording) return this;
    this._events.push({
      name,
      timestampMs: Date.now(),
      ...(attributes ? { attributes: { ...attributes } } : {}),
    });
    return this;
  }

  public end(endTimeMs?: number): void {
    if (!this._recording) return;
    this._recording = false;
    this._endTimeMs = endTimeMs ?? Date.now();
    if (this._status.code === "UNSET") {
      this._status = { code: "OK" };
    }
    this._onEnd?.(this);
  }

  public isRecording(): boolean {
    return this._recording;
  }

  public toSpanRecord(): SpanRecord {
    const end = this._endTimeMs ?? Date.now();
    return {
      traceId: this.spanContext.traceId,
      spanId: this.spanContext.spanId,
      ...(this.spanContext.parentSpanId
        ? { parentSpanId: this.spanContext.parentSpanId }
        : {}),
      name: this.name,
      kind: this.kind,
      startTimeMs: this.startTimeMs,
      endTimeMs: end,
      durationMs: Math.max(0, end - this.startTimeMs),
      attributes: { ...this._attributes },
      status: { ...this._status },
      events: this._events.map((e) => ({
        name: e.name,
        timestampMs: e.timestampMs,
        ...(e.attributes ? { attributes: { ...e.attributes } } : {}),
      })),
    };
  }
}
