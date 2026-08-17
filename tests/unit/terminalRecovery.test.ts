import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { restoreTerminal, installTerminalCrashHandlers } from "../../src/utils/terminal.js";
import { ErrorBoundary } from "../../src/ui/components/ErrorBoundary.js";

describe("Unit: DEF-25 Terminal Raw Mode Crash Recovery & Error Boundary", () => {
  it("restoreTerminal is idempotent and safe when stdin is not a TTY", () => {
    assert.doesNotThrow(() => {
      restoreTerminal();
      restoreTerminal();
      restoreTerminal();
    });
  });

  it("restoreTerminal does not throw when setRawMode is unavailable", () => {
    const stdin = process.stdin as NodeJS.ReadStream & { setRawMode?: (mode: boolean) => void };
    const original = stdin.setRawMode;
    try {
      stdin.setRawMode = () => {
        throw new Error("setRawMode failed");
      };
      assert.doesNotThrow(() => restoreTerminal());
    } finally {
      stdin.setRawMode = original;
    }
  });

  it("ErrorBoundary.getDerivedStateFromError captures the thrown error", () => {
    const boom = new Error("Simulated React render explosion");
    const next = ErrorBoundary.getDerivedStateFromError(boom);
    assert.equal(next.hasError, true);
    assert.equal(next.error, boom);
    assert.equal(next.error?.message, "Simulated React render explosion");
  });

  it("ErrorBoundary.createElement with a fallback does not throw at construction time", () => {
    function BrokenComponent(): React.ReactNode {
      throw new Error("Simulated React render explosion");
    }

    assert.doesNotThrow(() => {
      React.createElement(
        ErrorBoundary,
        {
          fallback: (err: Error) => React.createElement("div", null, `Caught: ${err.message}`),
        },
        React.createElement(BrokenComponent, null),
      );
    });
  });

  it("installTerminalCrashHandlers is a function the CLI can register once", () => {
    assert.equal(typeof installTerminalCrashHandlers, "function");
    assert.equal(typeof restoreTerminal, "function");
  });
});
