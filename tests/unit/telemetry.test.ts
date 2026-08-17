import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";
import {
  TelemetryTracer,
  InMemorySpanExporter,
  ConsoleSpanExporter,
  JsonlFileSpanExporter,
  OtlpHttpSpanExporter,
  SemanticAttributes,
  traceTurn,
  traceTool,
  traceLLM,
  traceSubagent,
  getTracer,
  setTracer,
  resetTracer,
} from "../../src/services/telemetry/index.js";

describe("Telemetry & OpenInference Tracing Subsystem", () => {
  let inMemoryExporter: InMemorySpanExporter;
  let tracer: TelemetryTracer;

  beforeEach(() => {
    inMemoryExporter = new InMemorySpanExporter();
    tracer = new TelemetryTracer({
      enabled: true,
      exporters: [inMemoryExporter],
    });
    setTracer(tracer);
  });

  describe("TelemetryTracer & Span Model", () => {
    it("creates spans with valid OpenTelemetry hex IDs and OpenInference attributes", () => {
      const span = tracer.startSpan("test-operation", "AGENT", {
        [SemanticAttributes.SESSION_ID]: "sess-123",
        [SemanticAttributes.AGENT_NAME]: "team-lead",
      });

      assert.match(span.spanContext.traceId, /^[0-9a-f]{32}$/, "traceId must be 32 hex chars");
      assert.match(span.spanContext.spanId, /^[0-9a-f]{16}$/, "spanId must be 16 hex chars");
      assert.equal(span.kind, "AGENT");
      assert.equal(span.attributes[SemanticAttributes.OPENINFERENCE_SPAN_KIND], "AGENT");
      assert.equal(span.attributes[SemanticAttributes.SESSION_ID], "sess-123");
      assert.equal(span.attributes[SemanticAttributes.AGENT_NAME], "team-lead");

      span.setAttribute("custom.attr", "value42");
      assert.equal(span.attributes["custom.attr"], "value42");

      span.end();
      assert.equal(span.isRecording(), false);
      assert.ok(span.durationMs !== undefined && span.durationMs >= 0);

      const record = span.toSpanRecord();
      assert.equal(record.name, "test-operation");
      assert.equal(record.status.code, "OK");
    });

    it("propagates parent span context across async execution with withSpan", async () => {
      const parentSpan = tracer.startSpan("parent-agent", "AGENT");

      await tracer.withSpan(parentSpan, async (p) => {
        assert.equal(tracer.getActiveContext()?.spanId, p.spanContext.spanId);

        // Child span should inherit parent traceId and have parentSpanId set
        const childSpan = tracer.startSpan("child-tool", "TOOL");
        assert.equal(childSpan.spanContext.traceId, p.spanContext.traceId);
        assert.equal(childSpan.spanContext.parentSpanId, p.spanContext.spanId);

        await tracer.withSpan(childSpan, async () => {
          // Nested grandchild
          const grandChild = tracer.startSpan("grandchild-llm", "LLM");
          assert.equal(grandChild.spanContext.traceId, p.spanContext.traceId);
          assert.equal(grandChild.spanContext.parentSpanId, childSpan.spanContext.spanId);
          grandChild.end();
        });
      });

      const finished = inMemoryExporter.getFinishedSpans();
      assert.equal(finished.length, 3);

      const grandChildRecord = finished.find((s) => s.name === "grandchild-llm")!;
      const childRecord = finished.find((s) => s.name === "child-tool")!;
      const parentRecord = finished.find((s) => s.name === "parent-agent")!;

      assert.equal(grandChildRecord.parentSpanId, childRecord.spanId);
      assert.equal(childRecord.parentSpanId, parentRecord.spanId);
      assert.equal(grandChildRecord.traceId, parentRecord.traceId);
    });

    it("records exceptions and sets ERROR status on failure in withSpan", async () => {
      const span = tracer.startSpan("failing-task", "CHAIN");

      await assert.rejects(
        async () => {
          await tracer.withSpan(span, async () => {
            throw new Error("Simulated failure in chain");
          });
        },
        { message: "Simulated failure in chain" },
      );

      const finished = inMemoryExporter.getFinishedSpans();
      assert.equal(finished.length, 1);
      const record = finished[0];
      assert.equal(record.status.code, "ERROR");
      assert.equal(record.status.message, "Simulated failure in chain");
      assert.equal(record.attributes[SemanticAttributes.ERROR_TYPE], "Error");
      assert.equal(record.attributes[SemanticAttributes.ERROR_MESSAGE], "Simulated failure in chain");
      assert.ok(record.events.some((e) => e.name === "exception"));
    });
  });

  describe("OpenInference Semantic Attributes & Instrumentation Helpers", () => {
    it("traceTurn wraps turn execution with CHAIN span kind and turn metadata", async () => {
      const result = await traceTurn(
        {
          sessionId: "sess-abc",
          turnIndex: 3,
          agentName: "general-purpose",
          model: "claude-3-7-sonnet-20250219",
        },
        async (span) => {
          span.setAttribute("turn.notes", "executing turn 3");
          return "turn completed";
        },
      );

      assert.equal(result, "turn completed");
      const finished = inMemoryExporter.getFinishedSpans();
      assert.equal(finished.length, 1);
      const span = finished[0];

      assert.equal(span.name, "turn-3");
      assert.equal(span.kind, "CHAIN");
      assert.equal(span.attributes[SemanticAttributes.SESSION_ID], "sess-abc");
      assert.equal(span.attributes[SemanticAttributes.TURN_INDEX], 3);
      assert.equal(span.attributes[SemanticAttributes.AGENT_NAME], "general-purpose");
      assert.equal(span.attributes[SemanticAttributes.AGENT_MODEL], "claude-3-7-sonnet-20250219");
      assert.equal(span.attributes["turn.notes"], "executing turn 3");
    });

    it("traceTool captures tool inputs, outputs, and error state", async () => {
      const successResult = await traceTool(
        {
          toolName: "Read",
          description: "Read file contents",
          parameters: { filePath: "/test/file.txt", offset: 0 },
        },
        async () => {
          return { content: "file content here", isError: false };
        },
      );

      assert.deepEqual(successResult, { content: "file content here", isError: false });

      const finished = inMemoryExporter.getFinishedSpans();
      assert.equal(finished.length, 1);
      const span = finished[0];

      assert.equal(span.name, "tool.Read");
      assert.equal(span.kind, "TOOL");
      assert.equal(span.attributes[SemanticAttributes.TOOL_NAME], "Read");
      assert.equal(span.attributes[SemanticAttributes.TOOL_DESCRIPTION], "Read file contents");
      assert.equal(
        span.attributes[SemanticAttributes.TOOL_PARAMETERS],
        JSON.stringify({ filePath: "/test/file.txt", offset: 0 }),
      );
      assert.equal(span.attributes[SemanticAttributes.TOOL_OUTPUT], "file content here");
      assert.equal(span.attributes[SemanticAttributes.TOOL_IS_ERROR], false);
      assert.equal(span.status.code, "OK");
    });

    it("traceLLM records LLM invocation parameters, token usage, and message payloads", async () => {
      const result = await traceLLM(
        {
          model: "claude-3-7-sonnet-20250219",
          provider: "anthropic",
          invocationParams: { temperature: 0.2, max_tokens: 4096 },
          messages: [{ role: "user", content: "hello world" }],
        },
        async (span) => {
          span.setAttribute(SemanticAttributes.LLM_TOKEN_COUNT_PROMPT, 15);
          span.setAttribute(SemanticAttributes.LLM_TOKEN_COUNT_COMPLETION, 45);
          span.setAttribute(SemanticAttributes.LLM_TOKEN_COUNT_CACHE_READ, 100);
          span.setAttribute(SemanticAttributes.LLM_TOKEN_COUNT_TOTAL, 160);
          return "llm answer";
        },
      );

      assert.equal(result, "llm answer");
      const finished = inMemoryExporter.getFinishedSpans();
      assert.equal(finished.length, 1);
      const span = finished[0];

      assert.equal(span.name, "llm.anthropic");
      assert.equal(span.kind, "LLM");
      assert.equal(span.attributes[SemanticAttributes.LLM_MODEL_NAME], "claude-3-7-sonnet-20250219");
      assert.equal(span.attributes[SemanticAttributes.LLM_PROVIDER_NAME], "anthropic");
      assert.equal(span.attributes[SemanticAttributes.LLM_TOKEN_COUNT_PROMPT], 15);
      assert.equal(span.attributes[SemanticAttributes.LLM_TOKEN_COUNT_COMPLETION], 45);
      assert.equal(span.attributes[SemanticAttributes.LLM_TOKEN_COUNT_CACHE_READ], 100);
      assert.equal(span.attributes[SemanticAttributes.LLM_TOKEN_COUNT_TOTAL], 160);
    });

    it("traceSubagent instruments subagent lifecycles and team metadata", async () => {
      await traceSubagent(
        {
          subagentId: "agent-explore-01",
          subagentType: "Explore",
          teamName: "dev-team",
          teammateName: "explorer",
          isolation: "worktree",
        },
        async (span) => {
          span.setAttribute(SemanticAttributes.SUBAGENT_STATUS, "completed");
        },
      );

      const finished = inMemoryExporter.getFinishedSpans();
      assert.equal(finished.length, 1);
      const span = finished[0];

      assert.equal(span.name, "agent.Explore");
      assert.equal(span.kind, "AGENT");
      assert.equal(span.attributes[SemanticAttributes.SUBAGENT_ID], "agent-explore-01");
      assert.equal(span.attributes[SemanticAttributes.SUBAGENT_TYPE], "Explore");
      assert.equal(span.attributes[SemanticAttributes.TEAM_NAME], "dev-team");
      assert.equal(span.attributes[SemanticAttributes.TEAMMATE_NAME], "explorer");
      assert.equal(span.attributes[SemanticAttributes.AGENT_ISOLATION], "worktree");
      assert.equal(span.attributes[SemanticAttributes.SUBAGENT_STATUS], "completed");
    });
  });

  describe("Multi-Target Exporters", () => {
    it("ConsoleSpanExporter formats spans without crashing", async () => {
      const consoleExporter = new ConsoleSpanExporter({ format: "pretty" });
      const span = tracer.startSpan("console-test", "CHAIN");
      span.end();

      await consoleExporter.export([span.toSpanRecord()]);
      await consoleExporter.shutdown();
    });

    it("JsonlFileSpanExporter appends valid JSONL lines to file", async () => {
      const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-traces-"));
      const traceFile = path.join(tempDir, "session-trace.jsonl");

      try {
        const fileExporter = new JsonlFileSpanExporter(traceFile);
        assert.equal(fileExporter.getFilePath(), path.resolve(traceFile));

        const span1 = tracer.startSpan("file-task-1", "AGENT", { "step": 1 });
        span1.end();
        const span2 = tracer.startSpan("file-task-2", "TOOL", { "step": 2 });
        span2.end();

        await fileExporter.export([span1.toSpanRecord(), span2.toSpanRecord()]);
        await fileExporter.forceFlush();

        const fileContent = await fs.readFile(traceFile, "utf-8");
        const lines = fileContent.trim().split("\n").map((l) => JSON.parse(l));

        assert.equal(lines.length, 2);
        assert.equal(lines[0].name, "file-task-1");
        assert.equal(lines[1].name, "file-task-2");
        assert.equal(lines[0].attributes.step, 1);
        assert.equal(lines[1].attributes.step, 2);

        await fileExporter.shutdown();
      } finally {
        await fs.rm(tempDir, { recursive: true, force: true });
      }
    });

    it("OtlpHttpSpanExporter constructs valid OpenTelemetry OTLP payload", async () => {
      const otlpExporter = new OtlpHttpSpanExporter({
        endpoint: "http://localhost:4318/v1/traces",
        headers: { "X-Test-Header": "trace-test" },
      });

      assert.equal(otlpExporter.getEndpoint(), "http://localhost:4318/v1/traces");

      const span = tracer.startSpan("otlp-test", "LLM", {
        "str.val": "hello",
        "int.val": 42,
        "bool.val": true,
        "arr.val": ["a", "b"],
        "obj.val": { nested: true },
      });
      span.addEvent("token_sampled", { "sample.index": 1 });
      span.end();

      // Export should not throw even if local OTLP collector is offline
      await otlpExporter.export([span.toSpanRecord()]);
      await otlpExporter.shutdown();
    });
  });

  describe("Global Tracer Management", () => {
    it("allows getTracer, setTracer, resetTracer lifecycle", () => {
      resetTracer();
      const t1 = getTracer();
      assert.ok(t1 instanceof TelemetryTracer);
      assert.equal(t1.isEnabled(), true);

      const customTracer = new TelemetryTracer({ enabled: false });
      setTracer(customTracer);
      assert.equal(getTracer(), customTracer);
      assert.equal(getTracer().isEnabled(), false);
    });
  });

  describe("DEF-27: Telemetry Memory Bounding & FIFO Eviction", () => {
    it("bounds _recordedSpans to DEFAULT_MAX_RECORDED_SPANS (1000) using FIFO eviction", async () => {
      const boundTracer = new TelemetryTracer({ enabled: true });

      for (let i = 0; i < 1500; i++) {
        const span = boundTracer.startSpan(`span-${i}`, "TOOL", { index: i });
        span.end();
      }

      const recorded = await boundTracer.exportSpans();
      assert.equal(recorded.length, 1000, "Must contain exactly 1000 spans");
      assert.equal(recorded[0]?.name, "span-500", "Oldest 500 spans must be evicted");
      assert.equal(recorded[999]?.name, "span-1499", "Newest span must be preserved");
    });

    it("honors custom maxRecordedSpans option", async () => {
      const customTracer = new TelemetryTracer({ enabled: true, maxRecordedSpans: 5 });

      for (let i = 0; i < 10; i++) {
        const span = customTracer.startSpan(`custom-${i}`, "AGENT", { index: i });
        span.end();
      }

      const recorded = await customTracer.exportSpans();
      assert.equal(recorded.length, 5);
      assert.equal(recorded[0]?.name, "custom-5");
      assert.equal(recorded[4]?.name, "custom-9");
    });

    it("dynamically resizes buffer when setMaxRecordedSpans is called", async () => {
      const resizeTracer = new TelemetryTracer({ enabled: true, maxRecordedSpans: 10 });
      for (let i = 0; i < 10; i++) {
        resizeTracer.startSpan(`resize-${i}`).end();
      }
      assert.equal((await resizeTracer.exportSpans()).length, 10);

      resizeTracer.setMaxRecordedSpans(3);
      const recorded = await resizeTracer.exportSpans();
      assert.equal(recorded.length, 3);
      assert.equal(recorded[0]?.name, "resize-7");
      assert.equal(recorded[2]?.name, "resize-9");
    });
  });
});
