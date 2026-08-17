/**
 * Build the final command string that shell tools hand to spawn().
 *
 * Delegates to the active platform driver (macOS Seatbelt, Linux Bubblewrap / Container,
 * Windows Restricted Token).
 */

import { getPlatformSandboxDriver } from "./availability.js";
import type { SandboxDriver, SandboxProfile, WrapWithSandboxResult } from "./types.js";

export type { WrapWithSandboxResult };

export function wrapWithSandbox(
  command: string,
  profile: SandboxProfile,
  driver?: SandboxDriver,
): WrapWithSandboxResult {
  const activeDriver = driver ?? getPlatformSandboxDriver();
  const res = activeDriver.wrapCommand(command, profile);
  // Support synchronous results from drivers
  if (res instanceof Promise) {
    throw new Error("Asynchronous sandbox driver wrapping must be awaited via driver.wrapCommand directly.");
  }
  return res;
}
