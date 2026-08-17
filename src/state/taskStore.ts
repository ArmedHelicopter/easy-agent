/**
 * Task V2 store — persistent task graph on disk.
 *
 * Replicates `claude-code-source-code/src/utils/tasks.ts`, dropping the
 * multi-agent pieces (teammate mailbox, claim-with-busy-check, team name
 * resolution) since Easy Agent is single-agent in stage 15.
 *
 * Layout (per task list):
 *
 *   ~/.easy-agent/tasks/<taskListId>/
 *     1.json
 *     2.json
 *     .highwatermark   <-- max id ever assigned, survives deletes/reset
 *     .lock            <-- proper-lockfile target for list-level ops
 *
 * One file per task gives us:
 *   - atomic per-task writes without reading the whole list
 *   - human-editable state (user can delete/move a single .json)
 *   - per-task locks so independent updates don't serialize
 *
 * `proper-lockfile` is used for list-level critical sections
 * (createTask, resetTaskList) to ensure id allocation and reset are
 * serialized across the process. Per-task updates use per-file locks.
 */

import { copyFile, mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { randomBytes } from "node:crypto";
import lockfile from "proper-lockfile";
import type { Task, TaskStatus } from "../types/task.js";
import { TASK_STATUSES } from "../types/task.js";
import { getTasksRoot } from "../utils/paths.js";

const HIGH_WATER_MARK_FILE = ".highwatermark";
const LOCK_FILE = ".lock";

// Retry budget matches the source: ~2.6s worst-case wait so concurrent
// callers queue rather than error out. Single-agent rarely contends, but
// a stray orphan process (e.g. a crashed earlier run) should still work.
const LOCK_OPTIONS = {
  retries: {
    retries: 30,
    minTimeout: 5,
    maxTimeout: 100,
  },
};

/**
 * Atomic write helper for task files. Writes to a temporary file in the
 * same directory, then renames the temporary file over the target file.
 * Retries on transient Windows file lock errors (EPERM / EACCES / EBUSY).
 */
async function writeTaskAtomic(filePath: string, content: string): Promise<void> {
  const dir = path.dirname(filePath);
  await mkdir(dir, { recursive: true });
  const rand = randomBytes(6).toString("hex");
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.${rand}.tmp`;

  await writeFile(tempPath, content, "utf-8");

  const maxRetries = 30;
  let lastError: unknown;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      await rename(tempPath, filePath);
      return;
    } catch (err: unknown) {
      lastError = err;
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (
        code === "EPERM" ||
        code === "EACCES" ||
        code === "EBUSY" ||
        code === "EMFILE" ||
        code === "ENFILE" ||
        code === "EEXIST"
      ) {
        // Windows cannot always atomically replace a dest that antivirus or
        // a lock-file helper still has open. Last attempt: copy-over + unlink.
        if (process.platform === "win32" && attempt === maxRetries - 1) {
          try {
            await copyFile(tempPath, filePath);
            await unlink(tempPath);
            return;
          } catch (copyErr) {
            lastError = copyErr;
          }
        }
        const jitter = Math.random() * 20;
        const delay = Math.min(10 * Math.pow(1.3, attempt) + jitter, 200);
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }
      break;
    }
  }

  try {
    await unlink(tempPath);
  } catch {
    // Ignore cleanup error
  }
  throw lastError;
}

// ─── Path helpers ──────────────────────────────────────────────────

/**
 * File-path sanitization. We restrict taskListId / taskId components to
 * the character class `[A-Za-z0-9_-]` — anything else becomes `-`. This
 * blocks `../` traversal and arbitrary symlink targets the model might
 * dream up when it sees the raw session id.
 */
export function sanitizePathComponent(input: string): string {
  return input.replace(/[^A-Za-z0-9_-]/g, "-");
}

/**
 * Resolve a sessionId to the corresponding task-list id.
 *
 * Single-agent keeps this 1-to-1. The function exists mostly as a seam
 * for future multi-agent work (leader team name, teammate context) —
 * callers shouldn't assume sessionId itself is safe to use as a path.
 */
export function getTaskListId(sessionId: string): string {
  return sessionId || "default";
}

export function getTasksDir(taskListId: string): string {
  return path.join(getTasksRoot(), sanitizePathComponent(taskListId));
}

export function getTaskPath(taskListId: string, taskId: string): string {
  return path.join(getTasksDir(taskListId), `${sanitizePathComponent(taskId)}.json`);
}

async function ensureTasksDir(taskListId: string): Promise<void> {
  await mkdir(getTasksDir(taskListId), { recursive: true });
}

/**
 * Ensure the list-level lock file exists.
 *
 * `proper-lockfile` refuses to lock a path that doesn't exist, so we
 * touch an empty sentinel file first. The `wx` flag makes the creation
 * idempotent across concurrent callers — the second writer's EEXIST is
 * benign and swallowed.
 */
async function ensureTaskListLockFile(taskListId: string): Promise<string> {
  await ensureTasksDir(taskListId);
  const lockPath = path.join(getTasksDir(taskListId), LOCK_FILE);
  try {
    await writeFile(lockPath, "", { flag: "wx" });
  } catch {
    // Already exists — fine.
  }
  return lockPath;
}

const inProcessQueues = new Map<string, Promise<unknown>>();

/**
 * Execute an operation under the list-level lock.
 * Serializes in-process requests to prevent ELOCKED race conditions in proper-lockfile
 * while enforcing cross-process file-level locking with retry backoff.
 */
async function withTaskListLock<T>(taskListId: string, fn: () => Promise<T>): Promise<T> {
  const lockPath = await ensureTaskListLockFile(taskListId);

  const prev = inProcessQueues.get(taskListId) ?? Promise.resolve();
  let releaseInProcess: () => void;
  const next = new Promise<void>((resolve) => {
    releaseInProcess = resolve;
  });
  inProcessQueues.set(taskListId, next);

  await prev.catch(() => {});

  let releaseFile: (() => Promise<void>) | undefined;
  try {
    releaseFile = await lockfile.lock(lockPath, LOCK_OPTIONS);
    return await fn();
  } finally {
    try {
      if (releaseFile) {
        await releaseFile();
      }
    } finally {
      if (inProcessQueues.get(taskListId) === next) {
        inProcessQueues.delete(taskListId);
      }
      releaseInProcess!();
    }
  }
}

// ─── High water mark ───────────────────────────────────────────────

function getHighWaterMarkPath(taskListId: string): string {
  return path.join(getTasksDir(taskListId), HIGH_WATER_MARK_FILE);
}

async function readHighWaterMark(taskListId: string): Promise<number> {
  try {
    const content = (await readFile(getHighWaterMarkPath(taskListId), "utf-8")).trim();
    const value = parseInt(content, 10);
    return Number.isNaN(value) ? 0 : value;
  } catch {
    return 0;
  }
}

async function writeHighWaterMark(taskListId: string, value: number): Promise<void> {
  await writeFile(getHighWaterMarkPath(taskListId), String(value));
}

async function findHighestTaskIdFromFiles(taskListId: string): Promise<number> {
  let files: string[];
  try {
    files = await readdir(getTasksDir(taskListId));
  } catch {
    return 0;
  }
  let highest = 0;
  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    const parsed = parseInt(file.replace(".json", ""), 10);
    if (!Number.isNaN(parsed) && parsed > highest) {
      highest = parsed;
    }
  }
  return highest;
}

async function findHighestTaskId(taskListId: string): Promise<number> {
  const [fromFiles, fromMark] = await Promise.all([
    findHighestTaskIdFromFiles(taskListId),
    readHighWaterMark(taskListId),
  ]);
  return Math.max(fromFiles, fromMark);
}

// ─── Validation ────────────────────────────────────────────────────

function isTaskStatus(value: unknown): value is TaskStatus {
  return typeof value === "string" && (TASK_STATUSES as readonly string[]).includes(value);
}

function parseTask(raw: unknown): Task | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== "string" || typeof obj.subject !== "string") return null;
  if (typeof obj.description !== "string") return null;
  if (!isTaskStatus(obj.status)) return null;
  const blocks = Array.isArray(obj.blocks)
    ? obj.blocks.filter((x): x is string => typeof x === "string")
    : [];
  const blockedBy = Array.isArray(obj.blockedBy)
    ? obj.blockedBy.filter((x): x is string => typeof x === "string")
    : [];
  return {
    id: obj.id,
    subject: obj.subject,
    description: obj.description,
    activeForm: typeof obj.activeForm === "string" ? obj.activeForm : undefined,
    owner: typeof obj.owner === "string" ? obj.owner : undefined,
    status: obj.status,
    blocks,
    blockedBy,
    metadata:
      obj.metadata && typeof obj.metadata === "object" && !Array.isArray(obj.metadata)
        ? (obj.metadata as Record<string, unknown>)
        : undefined,
  };
}

// ─── Signal (for UI refresh) ───────────────────────────────────────

type TaskListener = (taskListId: string) => void;
const taskListeners = new Set<TaskListener>();

/**
 * Subscribe to in-process task updates. Listeners fire after every
 * mutation (create/update/delete/reset). Filter by taskListId in the
 * subscriber — the store has no per-list channels.
 */
export function subscribeTasks(listener: TaskListener): () => void {
  taskListeners.add(listener);
  return () => {
    taskListeners.delete(listener);
  };
}

function notifyTasksUpdated(taskListId: string): void {
  for (const listener of taskListeners) {
    try {
      listener(taskListId);
    } catch {
      // Never let UI subscribers break a mutation.
    }
  }
}

// ─── CRUD ──────────────────────────────────────────────────────────

/**
 * Create a new task. Uses a list-level lock so concurrent creators
 * can't collide on the same id.
 */
export async function createTask(taskListId: string, data: Omit<Task, "id">): Promise<string> {
  return withTaskListLock(taskListId, async () => {
    const highest = await findHighestTaskId(taskListId);
    const id = String(highest + 1);
    const task: Task = { id, ...data };
    await writeTaskAtomic(getTaskPath(taskListId, id), JSON.stringify(task, null, 2));
    notifyTasksUpdated(taskListId);
    return id;
  });
}

export async function getTask(taskListId: string, taskId: string): Promise<Task | null> {
  try {
    const content = await readFile(getTaskPath(taskListId, taskId), "utf-8");
    return parseTask(JSON.parse(content));
  } catch (error: unknown) {
    const err = error as NodeJS.ErrnoException;
    if (err?.code === "ENOENT") return null;
    return null;
  }
}

export async function listTasks(taskListId: string): Promise<Task[]> {
  let files: string[];
  try {
    files = await readdir(getTasksDir(taskListId));
  } catch {
    return [];
  }
  const ids = files
    .filter((f) => f.endsWith(".json") && !f.startsWith("."))
    .map((f) => f.replace(".json", ""));
  const tasks = await Promise.all(ids.map((id) => getTask(taskListId, id)));
  return tasks.filter((t): t is Task => t !== null);
}

export type TaskUpdater =
  | Partial<Omit<Task, "id">>
  | ((current: Task) => Partial<Omit<Task, "id">>);

/**
 * Internal update primitive — caller must already hold the per-task lock.
 * Used by deleteTask's cascade to avoid acquiring a lock we already own.
 */
async function updateTaskUnsafe(
  taskListId: string,
  taskId: string,
  updates: TaskUpdater,
): Promise<Task | null> {
  const existing = await getTask(taskListId, taskId);
  if (!existing) return null;
  const resolvedUpdates = typeof updates === "function" ? updates(existing) : updates;
  const updated: Task = { ...existing, ...resolvedUpdates, id: taskId };

  const blocksChanged =
    "blocks" in resolvedUpdates &&
    JSON.stringify(updated.blocks) !== JSON.stringify(existing.blocks);
  const blockedByChanged =
    "blockedBy" in resolvedUpdates &&
    JSON.stringify(updated.blockedBy) !== JSON.stringify(existing.blockedBy);

  if (blocksChanged || blockedByChanged) {
    const siblings = await listTasks(taskListId);
    const projected = siblings.map((t) => (t.id === taskId ? updated : t));
    if (graphHasCycle(projected)) {
      return null;
    }
  }

  await writeTaskAtomic(getTaskPath(taskListId, taskId), JSON.stringify(updated, null, 2));
  notifyTasksUpdated(taskListId);
  return updated;
}

/**
 * Update a task. Per-task lock isolates concurrent updates to different
 * tasks — only concurrent updates to the SAME task serialize.
 */
export async function updateTask(
  taskListId: string,
  taskId: string,
  updates: TaskUpdater,
): Promise<Task | null> {
  const taskPath = getTaskPath(taskListId, taskId);
  let release: (() => Promise<void>) | undefined;
  try {
    release = await lockfile.lock(taskPath, LOCK_OPTIONS);
  } catch (error: unknown) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === "ENOENT") return null;
    throw error;
  }
  try {
    return await updateTaskUnsafe(taskListId, taskId, updates);
  } finally {
    if (release) {
      try {
        await release();
      } catch {
        // Lock release races are not user-visible failures.
      }
    }
  }
}

/**
 * Delete a task. Records the id in the high water mark first so we
 * never reassign it to a new task after reset, then cascades the blocks
 * / blockedBy references in siblings.
 */
export async function deleteTask(taskListId: string, taskId: string): Promise<boolean> {
  const numericId = parseInt(taskId, 10);
  if (!Number.isNaN(numericId)) {
    const mark = await readHighWaterMark(taskListId);
    if (numericId > mark) {
      await writeHighWaterMark(taskListId, numericId);
    }
  }

  const taskPath = getTaskPath(taskListId, taskId);
  try {
    await unlink(taskPath);
  } catch (error: unknown) {
    const err = error as NodeJS.ErrnoException;
    if (err?.code === "ENOENT") return false;
    throw error;
  }

  // Clean up lockfile directory if present (DEF-29)
  try {
    const { rm } = await import("node:fs/promises");
    await rm(`${taskPath}.lock`, { recursive: true, force: true });
  } catch {
    // Ignore lock cleanup error
  }

  // Cascade: remove references to the deleted task in every sibling.
  const siblings = await listTasks(taskListId);
  for (const sibling of siblings) {
    await updateTask(taskListId, sibling.id, (current) => {
      const newBlocks = current.blocks.filter((id) => id !== taskId);
      const newBlockedBy = current.blockedBy.filter((id) => id !== taskId);
      if (
        newBlocks.length !== current.blocks.length ||
        newBlockedBy.length !== current.blockedBy.length
      ) {
        return {
          blocks: newBlocks,
          blockedBy: newBlockedBy,
        };
      }
      return {};
    });
  }

  notifyTasksUpdated(taskListId);
  return true;
}

/**
 * Check whether adding an edge fromTaskId -> toTaskId would create a cycle.
 * Traverses from toTaskId following `blocks` edges to see if fromTaskId is reachable.
 */
function wouldCreateCycle(
  tasks: readonly Task[],
  fromTaskId: string,
  toTaskId: string,
): boolean {
  if (fromTaskId === toTaskId) return true;

  const adj = new Map<string, string[]>();
  for (const t of tasks) {
    adj.set(t.id, t.blocks);
  }

  const visited = new Set<string>();
  const queue: string[] = [toTaskId];
  visited.add(toTaskId);

  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (curr === fromTaskId) {
      return true;
    }
    const neighbors = adj.get(curr) ?? [];
    for (const next of neighbors) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }

  return false;
}

/** True if the projected `blocks` graph contains a directed cycle. */
function graphHasCycle(tasks: readonly Task[]): boolean {
  const adj = new Map<string, string[]>();
  for (const t of tasks) {
    adj.set(t.id, t.blocks);
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();

  const dfs = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    for (const next of adj.get(id) ?? []) {
      if (dfs(next)) return true;
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  };

  for (const t of tasks) {
    if (dfs(t.id)) return true;
  }
  return false;
}

/**
 * Bidirectional dependency link: `from` blocks `to`.
 * Uses list-level lock for transactional consistency and enforces DAG cycle prevention (DEF-30).
 */
export async function blockTask(
  taskListId: string,
  fromTaskId: string,
  toTaskId: string,
): Promise<boolean> {
  if (fromTaskId === toTaskId) {
    return false;
  }

  return withTaskListLock(taskListId, async () => {
    const allTasks = await listTasks(taskListId);
    const from = allTasks.find((t) => t.id === fromTaskId);
    const to = allTasks.find((t) => t.id === toTaskId);
    if (!from || !to) {
      return false;
    }

    // Idempotent: already linked
    if (from.blocks.includes(toTaskId) && to.blockedBy.includes(fromTaskId)) {
      return true;
    }

    // Cycle detection: reject if toTaskId can reach fromTaskId
    if (wouldCreateCycle(allTasks, fromTaskId, toTaskId)) {
      return false;
    }

    const updatedFrom = await updateTaskUnsafe(taskListId, fromTaskId, (current) => {
      if (current.blocks.includes(toTaskId)) return {};
      return { blocks: [...current.blocks, toTaskId] };
    });

    const updatedTo = await updateTaskUnsafe(taskListId, toTaskId, (current) => {
      if (current.blockedBy.includes(fromTaskId)) return {};
      return { blockedBy: [...current.blockedBy, fromTaskId] };
    });

    if (!updatedFrom || !updatedTo) {
      return false;
    }
    return true;
  });
}

/**
 * Reset a task list: delete every task file, but remember the highest
 * id we ever assigned so future creates don't reuse a stale id.
 *
 * This is explicit (`/tasks reset`). We never auto-reset on `/clear` —
 * the user may want to keep a task graph across conversation clears.
 */
export async function resetTaskList(taskListId: string): Promise<void> {
  return withTaskListLock(taskListId, async () => {
    const current = await findHighestTaskIdFromFiles(taskListId);
    if (current > 0) {
      const existing = await readHighWaterMark(taskListId);
      if (current > existing) {
        await writeHighWaterMark(taskListId, current);
      }
    }

    let files: string[];
    try {
      files = await readdir(getTasksDir(taskListId));
    } catch {
      return;
    }

    for (const file of files) {
      if (file.endsWith(".json") && !file.startsWith(".")) {
        try {
          await unlink(path.join(getTasksDir(taskListId), file));
        } catch {
          // Another deleter won; fine.
        }
      }
    }
    notifyTasksUpdated(taskListId);
  });
}

// ─── Derived helpers ───────────────────────────────────────────────

/**
 * A task is "ready" when it's pending, unowned (single-agent), and all
 * upstream blockers are completed. This is the predicate the model uses
 * to pick its next TaskList entry.
 */
export function isReady(task: Task, tasks: readonly Task[]): boolean {
  if (task.status !== "pending") return false;
  const unresolved = new Set(tasks.filter((t) => t.status !== "completed").map((t) => t.id));
  return task.blockedBy.every((id) => !unresolved.has(id));
}
