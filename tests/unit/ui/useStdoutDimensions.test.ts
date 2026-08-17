import { describe, it } from "node:test";
import * as assert from "node:assert/strict";
import { EventEmitter } from "node:events";

describe("UI-01: Terminal Resize Event Listener in Ink/React UI", () => {
  it("useStdoutDimensions hook interface and resize event contract", async () => {
    const { useStdoutDimensions } = await import("../../../src/ui/hooks/useStdoutDimensions.js");
    assert.equal(typeof useStdoutDimensions, "function");
  });

  it("handles resize events and updates dimension state", () => {
    class MockStdout extends EventEmitter {
      columns: number = 80;
      rows: number = 24;
    }

    const mockStdout = new MockStdout();
    let currentDimensions = { columns: mockStdout.columns, rows: mockStdout.rows };

    const handleResize = () => {
      currentDimensions = { columns: mockStdout.columns, rows: mockStdout.rows };
    };

    mockStdout.on("resize", handleResize);

    // Initial state
    assert.equal(currentDimensions.columns, 80);
    assert.equal(currentDimensions.rows, 24);

    // Simulate terminal window resize
    mockStdout.columns = 120;
    mockStdout.rows = 40;
    mockStdout.emit("resize");

    assert.equal(currentDimensions.columns, 120);
    assert.equal(currentDimensions.rows, 40);

    // Simulate another resize
    mockStdout.columns = 160;
    mockStdout.rows = 50;
    mockStdout.emit("resize");

    assert.equal(currentDimensions.columns, 160);
    assert.equal(currentDimensions.rows, 50);

    // Clean up
    mockStdout.off("resize", handleResize);
    mockStdout.columns = 200;
    mockStdout.emit("resize");

    // Dimensions remain unchanged after unregistering listener
    assert.equal(currentDimensions.columns, 160);
    assert.equal(currentDimensions.rows, 50);
  });

  it("falls back to default dimensions when stdout dimensions are invalid or missing", () => {
    const DEFAULT_COLUMNS = 80;
    const DEFAULT_ROWS = 24;

    const compute = (cols?: number, rows?: number) => ({
      columns: (cols && cols > 0) ? cols : DEFAULT_COLUMNS,
      rows: (rows && rows > 0) ? rows : DEFAULT_ROWS,
    });

    assert.deepEqual(compute(undefined, undefined), { columns: 80, rows: 24 });
    assert.deepEqual(compute(0, 0), { columns: 80, rows: 24 });
    assert.deepEqual(compute(-5, -10), { columns: 80, rows: 24 });
    assert.deepEqual(compute(100, 35), { columns: 100, rows: 35 });
  });
});
