/**
 * Terminal raw-mode restoration (DEF-25).
 *
 * Kept out of `entrypoint/cli.ts` so tests and other modules can restore
 * TTY state without importing the CLI entrypoint (which starts the app).
 */

/**
 * Disable stdin raw mode and restore cursor visibility.
 * Safe to call when stdin/stdout are not TTYs or when already restored.
 */
export function restoreTerminal(): void {
  try {
    if (process.stdin.isTTY && typeof process.stdin.setRawMode === "function") {
      process.stdin.setRawMode(false);
    }
  } catch {
    // Redirected stdin / already-destroyed streams
  }

  try {
    // Only write ANSI sequences to a real TTY. Writing them in tests or
    // piped stdout pollutes output and can confuse consumers.
    if (process.stdout.isTTY) {
      process.stdout.write("\x1B[?25h\x1B[0m");
    }
  } catch {
    // Ignore write errors during teardown
  }
}

/**
 * Install process-level handlers that restore the TTY before exit.
 * Call once from the CLI entrypoint — not from library imports.
 */
export function installTerminalCrashHandlers(): void {
  process.on("uncaughtException", (error: Error) => {
    restoreTerminal();
    console.error(`\n[easy-agent fatal error]: ${error?.stack || error?.message || error}\n`);
    process.exit(1);
  });

  process.on("unhandledRejection", (reason: unknown) => {
    restoreTerminal();
    const message = reason instanceof Error ? reason.stack || reason.message : String(reason);
    console.error(`\n[easy-agent unhandled rejection]: ${message}\n`);
    process.exit(1);
  });

  process.on("exit", () => {
    restoreTerminal();
  });

  process.on("SIGINT", () => {
    restoreTerminal();
    process.exit(130);
  });

  process.on("SIGTERM", () => {
    restoreTerminal();
    process.exit(143);
  });
}
