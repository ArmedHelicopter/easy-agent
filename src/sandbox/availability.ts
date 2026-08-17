/**
 * Detect whether the sandbox can actually run on the current host.
 *
 * Provides dynamic platform detection and driver factory resolution for
 * macOS (Seatbelt), Linux (Bubblewrap / Container), and Windows (Restricted Token).
 */

import {
  MacosSeatbeltDriver,
  LinuxBwrapDriver,
  LinuxContainerDriver,
  WindowsTokenDriver,
  NoopSandboxDriver,
} from "./drivers/index.js";
import type { SandboxDriver } from "./types.js";

let cachedDriver: SandboxDriver | undefined;
let cachedSupported: boolean | undefined;
let cachedReason: string | undefined;

/**
 * Returns the appropriate sandbox driver instance for the current or specified platform.
 */
export function getPlatformSandboxDriver(platform: NodeJS.Platform = process.platform): SandboxDriver {
  if (platform === "darwin") {
    return new MacosSeatbeltDriver();
  }
  if (platform === "linux") {
    const bwrap = new LinuxBwrapDriver();
    if (bwrap.isAvailable()) return bwrap;
    const container = new LinuxContainerDriver();
    if (container.isAvailable()) return container;
    return bwrap;
  }
  if (platform === "win32") {
    return new WindowsTokenDriver();
  }
  return new NoopSandboxDriver();
}

/**
 * Returns true if the host platform has a supported sandbox driver.
 */
export function isPlatformSupported(platform: NodeJS.Platform = process.platform): boolean {
  return platform === "darwin" || platform === "linux" || platform === "win32";
}

/**
 * Returns a reason string if the user enabled the sandbox but it
 * cannot run; returns undefined otherwise. Caller should print this
 * once at CLI startup.
 *
 * Result is cached after the first call — sandbox availability does
 * not change during a process lifetime.
 */
export function getSandboxUnavailableReason(enabledInSettings: boolean): string | undefined {
  if (!enabledInSettings) return undefined;

  if (cachedReason !== undefined) return cachedReason || undefined;
  if (cachedSupported === true) return undefined;

  if (!isPlatformSupported()) {
    cachedSupported = false;
    cachedReason = `sandbox.enabled is true but ${process.platform} is not supported.`;
    return cachedReason;
  }

  const driver = cachedDriver ?? getPlatformSandboxDriver();
  cachedDriver = driver;

  if (!driver.isAvailable()) {
    cachedSupported = false;
    cachedReason =
      driver.getUnavailableReason() ??
      `sandbox.enabled is true but sandbox driver "${driver.name}" is not ready on ${process.platform}.`;
    return cachedReason;
  }

  cachedSupported = true;
  cachedReason = "";
  return undefined;
}

/**
 * "Can the sandbox actually run right now?" — fast, cached, no I/O after
 * the first call. Used by `shouldUseSandbox()` on every command invocation.
 */
export function isSandboxRuntimeReady(): boolean {
  if (cachedSupported !== undefined) return cachedSupported;
  const driver = cachedDriver ?? getPlatformSandboxDriver();
  cachedDriver = driver;
  cachedSupported = isPlatformSupported() && driver.isAvailable();
  return cachedSupported;
}

/** Test-only — reset memoization. */
export function _resetAvailabilityCache(): void {
  cachedDriver = undefined;
  cachedSupported = undefined;
  cachedReason = undefined;
}
