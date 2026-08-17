/**
 * Cross-platform process tree termination.
 *
 * On Windows, `process.kill()` / `child.kill()` only terminates the root
 * process wrapper (e.g. cmd.exe or npx.cmd), leaving descendant node/python/MCP
 * processes running as orphaned zombies. We invoke `taskkill /pid <PID> /T /F`
 * to terminate the entire process hierarchy.
 *
 * On POSIX, process groups are signaled via `process.kill(-pid, signal)`.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Retrieves all descendant process IDs of a given parent PID on POSIX systems.
 */
async function getPosixDescendants(rootPid: number): Promise<number[]> {
  const pids: number[] = [];
  const queue: number[] = [rootPid];

  while (queue.length > 0) {
    const current = queue.shift()!;
    let children: number[] = [];

    try {
      const { stdout } = await execFileAsync("pgrep", ["-P", String(current)]);
      children = stdout
        .trim()
        .split(/\s+/)
        .map(Number)
        .filter((n) => !isNaN(n) && n > 0);
    } catch {
      // pgrep returns exit code 1 if no child processes are found
      try {
        const { stdout } = await execFileAsync("ps", ["-o", "pid=", "--ppid", String(current)]);
        children = stdout
          .trim()
          .split(/\s+/)
          .map(Number)
          .filter((n) => !isNaN(n) && n > 0);
      } catch {
        children = [];
      }
    }

    for (const childPid of children) {
      if (!pids.includes(childPid)) {
        pids.push(childPid);
        queue.push(childPid);
      }
    }
  }

  return pids;
}

export async function killProcessTree(
  pid: number | undefined,
  signal: NodeJS.Signals = "SIGTERM",
): Promise<void> {
  if (!pid || pid <= 0) return;

  if (process.platform === "win32") {
    try {
      await execFileAsync("taskkill", ["/pid", String(pid), "/T", "/F"]);
    } catch {
      // Best-effort: process tree may have already exited or taskkill not available
      try {
        process.kill(pid, signal);
      } catch {
        // Ignore if already dead
      }
    }
  } else {
    // POSIX process tree termination:
    // 1. Try process group kill in case process was spawned with detached: true
    let pgidSuccess = false;
    try {
      process.kill(-pid, signal);
      pgidSuccess = true;
    } catch {
      pgidSuccess = false;
    }

    // 2. Find and kill all descendant processes bottom-up
    try {
      const descendants = await getPosixDescendants(pid);
      for (const descPid of descendants.reverse()) {
        try {
          process.kill(descPid, signal);
        } catch {
          // Ignore if already terminated
        }
      }
    } catch {
      // Ignore enumeration failures
    }

    // 3. Signal root process directly if not already killed by PGID
    if (!pgidSuccess) {
      try {
        process.kill(pid, signal);
      } catch {
        // Best-effort: process already dead
      }
    }
  }
}
