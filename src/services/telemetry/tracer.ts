/**
 * TelemetryTracer implementation managing span lifecycles, async context propagation,
 * and dispatch to multi-target exporters.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import type {
  OpenInferenceSpanKind,
  SpanContext,
  SpanExporter,
  SpanRecord,
  TelemetrySpan,
} from "./types.js";
import { TelemetrySpanImpl } from "./span.js";

export const DEFAULT_MAX_RECORDED_SPANS = 1000;

export interface TelemetryTracerOptions {
  enabled?: boolean;
  exporters?: SpanExporter[];
  maxRecordedSpans?: number;
}

export class TelemetryTracer {
  private _asyncLocalStorage = new AsyncLocalStorage<SpanContext | undefined>();
  private _exporters: SpanExporter[] = [];
  private _enabled = true;
  private _activeSpans = new Set<TelemetrySpan>();
  private _recordedSpans: SpanRecord[] = [];
  private _maxRecordedSpans: number;

  constructor(options?: TelemetryTracerOptions) {
    if (options?.enabled !== undefined) {
      this._enabled = options.enabled;
    }
    if (options?.exporters) {
      this._exporters.push(...options.exporters);
    }
    this._maxRecordedSpans =
      options?.maxRecordedSpans !== undefined
        ? Math.max(1, options.maxRecordedSpans)
        : DEFAULT_MAX_RECORDED_SPANS;
  }

  public getMaxRecordedSpans(): number {
    return this._maxRecordedSpans;
  }

  public setMaxRecordedSpans(max: number): void {
    this._maxRecordedSpans = Math.max(1, max);
    if (this._recordedSpans.length > this._maxRecordedSpans) {
      this._recordedSpans.splice(0, this._recordedSpans.length - this._maxRecordedSpans);
    }
  }

  public getRecordedSpansCount(): number {
    return this._recordedSpans.length;
  }

  public isEnabled(): boolean {
    return this._enabled;
  }

  public setEnabled(enabled: boolean): void {
    this._enabled = enabled;
  }

  public getActiveContext(): SpanContext | undefined {
    return this._asyncLocalStorage.getStore();
  }

  public startSpan(
    name: string,
    kind: OpenInferenceSpanKind = "CHAIN",
    attributes?: Record<string, unknown>,
    parentContext?: SpanContext,
  ): TelemetrySpan {
    const activeContext = parentContext ?? this.getActiveContext();

    const span = new TelemetrySpanImpl({
      name,
      kind,
      parentContext: activeContext,
      attributes,
      onEnd: (endedSpan) => {
        this._activeSpans.delete(endedSpan);
        void this.recordSpan(endedSpan);
      },
    });

    if (this._enabled) {
      this._activeSpans.add(span);
    }

    return span;
  }

  public async withSpan<T>(
    span: TelemetrySpan,
    fn: (span: TelemetrySpan) => Promise<T> | T,
  ): Promise<T> {
    return this._asyncLocalStorage.run(span.spanContext, async () => {
      try {
        const result = await fn(span);
        return result;
      } catch (error) {
        span.recordException(error);
        throw error;
      } finally {
        if (span.isRecording()) {
          span.end();
        }
      }
    });
  }

  public async recordSpan(span: TelemetrySpan): Promise<void> {
    if (!this._enabled) return;
    const record = span.toSpanRecord();
    this._recordedSpans.push(record);

    // DEF-27: FIFO Ring-Buffer eviction to prevent unbounded memory growth
    if (this._recordedSpans.length > this._maxRecordedSpans) {
      this._recordedSpans.splice(0, this._recordedSpans.length - this._maxRecordedSpans);
    }

    if (this._exporters.length > 0) {
      await Promise.allSettled(this._exporters.map((exporter) => exporter.export([record])));
    }
  }

  public addExporter(exporter: SpanExporter): void {
    if (!this._exporters.includes(exporter)) {
      this._exporters.push(exporter);
    }
  }

  public removeExporter(exporter: SpanExporter): void {
    const idx = this._exporters.indexOf(exporter);
    if (idx >= 0) {
      this._exporters.splice(idx, 1);
    }
  }

  public getExporters(): SpanExporter[] {
    return [...this._exporters];
  }

  public async exportSpans(): Promise<SpanRecord[]> {
    return [...this._recordedSpans];
  }

  public clearRecordedSpans(): void {
    this._recordedSpans = [];
  }

  public async forceFlush(): Promise<void> {
    await Promise.allSettled(
      this._exporters.map(async (exp) => {
        if (exp.forceFlush) {
          await exp.forceFlush();
        }
      }),
    );
  }

  public async shutdown(): Promise<void> {
    await Promise.allSettled(this._exporters.map((exp) => exp.shutdown()));
    this._exporters = [];
    this._activeSpans.clear();
    this._recordedSpans = [];
  }
}
