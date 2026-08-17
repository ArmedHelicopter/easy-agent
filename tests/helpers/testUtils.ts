/**
 * Shared cross-platform helpers for the integration test suite.
 *
 * Two problems only bite on Windows and are easy to get subtly wrong inline:
 *
 * 1. `os.homedir()` (used by `src/utils/paths.ts` for every `~/.easy-agent/...`
 *    path) reads `USERPROFILE` on Windows and `HOME` on POSIX. A test that
 *    overrides only `process.env.HOME` therefore fails to isolate on Windows —
 *    every `~/.easy-agent/...` path silently lands in the real user profile,
 *    so assertions compare against the wrong directory. `isolateHome` points
 *    BOTH variables at the sandbox dir so `os.homedir()` resolves correctly
 *    everywhere, and returns a restore function.
 *
 * 2. `fs.rm(..., { recursive: true, force: true })` does not retry transient
 *    `EBUSY`/`EPERM`/`ENOTEMPTY` — Windows (and sometimes antivirus/indexers)
 *    holds a handle on freshly-created temp dirs for a beat, so an immediate
 *    cleanup throws. `rmRetry` retries a few times before giving up.
 */

import * as fs from "node:fs/promises";

/**
 * Point `os.homedir()` at `dir` for the duration of the call. Overrides both
 * `HOME` (POSIX) and `USERPROFILE` (Windows) so path resolution is isolated
 * on every platform. Returns a restore function — call it in a `finally`.
 */
export function isolateHome(dir: string): () => void {
  const prevHome = process.env.HOME;
  const prevUserProfile = process.env.USERPROFILE;
  process.env.HOME = dir;
  process.env.USERPROFILE = dir;
  return () => {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = prevUserProfile;
  };
}

/**
 * Remove `target` (recursively), retrying on transient Windows handle locks.
 * Mirrors `fs.rm`'s `{ recursive: true, force: true }` semantics — it never
 * throws on ENOENT, and only gives up after `retries` attempts on lock errors.
 */
export async function rmRetry(
  target: string,
  opts: { retries?: number; delayMs?: number } = {},
): Promise<void> {
  const retries = opts.retries ?? 5;
  const delayMs = opts.delayMs ?? 50;
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rm(target, { recursive: true, force: true });
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      const transient = code === "EBUSY" || code === "EPERM" || code === "ENOTEMPTY";
      if (transient && attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw err;
    }
  }
}
