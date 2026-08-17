import { test } from "node:test";
import assert from "node:assert/strict";
import * as os from "node:os";
import * as path from "node:path";
import * as fs from "node:fs/promises";
import {
  blockTask,
  createTask,
  getTask,
  getTaskListId,
  updateTask,
} from "../../src/state/taskStore.js";
import { isolateHome, rmRetry } from "../helpers/testUtils.js";

test("taskStore: functional updater support in updateTask", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-taskstore-"));
  const restoreHome = isolateHome(tmpDir);
  const taskListId = getTaskListId(`test-func-update-${Date.now()}`);

  try {
    const id = await createTask(taskListId, {
      subject: "Initial subject",
      description: "Initial description",
      status: "pending",
      blocks: [],
      blockedBy: [],
      metadata: { count: 0 },
    });

    // Update using a functional updater
    const updated = await updateTask(taskListId, id, (current) => {
      const prevCount = (current.metadata?.count as number) ?? 0;
      return {
        subject: `${current.subject} (updated)`,
        metadata: { count: prevCount + 1 },
      };
    });

    assert.ok(updated);
    assert.equal(updated.subject, "Initial subject (updated)");
    assert.equal(updated.metadata?.count, 1);

    const fetched = await getTask(taskListId, id);
    assert.ok(fetched);
    assert.equal(fetched.metadata?.count, 1);
  } finally {
    restoreHome();
    await rmRetry(tmpDir);
  }
});

test("taskStore: concurrent blockTask operations eliminate TOCTOU dependency loss (STATE-01)", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-taskstore-"));
  const restoreHome = isolateHome(tmpDir);
  const taskListId = getTaskListId(`test-block-concurrency-${Date.now()}`);
  const NUM_DEPENDENTS = 20;

  try {
    // 1. Create a root task that will block 20 dependent tasks
    const rootId = await createTask(taskListId, {
      subject: "Root Setup Task",
      description: "Must be finished first",
      status: "pending",
      blocks: [],
      blockedBy: [],
    });

    // 2. Create 20 dependent tasks
    const dependentIds: string[] = [];
    for (let i = 0; i < NUM_DEPENDENTS; i++) {
      const depId = await createTask(taskListId, {
        subject: `Subtask ${i}`,
        description: `Parallel subtask number ${i}`,
        status: "pending",
        blocks: [],
        blockedBy: [],
      });
      dependentIds.push(depId);
    }

    // 3. Concurrently invoke blockTask(taskListId, rootId, depId) for all 20 tasks
    const blockPromises = dependentIds.map((depId) =>
      blockTask(taskListId, rootId, depId),
    );

    const results = await Promise.all(blockPromises);
    for (const res of results) {
      assert.equal(res, true, "blockTask should return true for valid tasks");
    }

    // 4. Inspect root task
    const rootTask = await getTask(taskListId, rootId);
    assert.ok(rootTask);
    assert.equal(
      rootTask.blocks.length,
      NUM_DEPENDENTS,
      `Root task must have all ${NUM_DEPENDENTS} dependent task IDs in blocks array (no lost updates)`,
    );

    for (const depId of dependentIds) {
      assert.equal(
        rootTask.blocks.includes(depId),
        true,
        `Root task blocks array must include dependent task ${depId}`,
      );
    }

    // 5. Inspect all dependent tasks
    for (const depId of dependentIds) {
      const depTask = await getTask(taskListId, depId);
      assert.ok(depTask);
      assert.deepEqual(
        depTask.blockedBy,
        [rootId],
        `Dependent task ${depId} must have [${rootId}] in blockedBy`,
      );
    }
  } finally {
    restoreHome();
    await rmRetry(tmpDir);
  }
});

test("taskStore: concurrent bidirectional dependency wiring across mesh", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-taskstore-"));
  const restoreHome = isolateHome(tmpDir);
  const taskListId = getTaskListId(`test-mesh-concurrency-${Date.now()}`);

  try {
    // Create 6 tasks: t0, t1, t2, t3, t4, t5
    const taskIds: string[] = [];
    for (let i = 0; i < 6; i++) {
      const id = await createTask(taskListId, {
        subject: `Task ${i}`,
        description: `Description ${i}`,
        status: "pending",
        blocks: [],
        blockedBy: [],
      });
      taskIds.push(id);
    }

    // Concurrently add pairs: (0->1), (0->2), (1->3), (2->3), (3->4), (3->5)
    const pairs: [number, number][] = [
      [0, 1],
      [0, 2],
      [1, 3],
      [2, 3],
      [3, 4],
      [3, 5],
    ];

    await Promise.all(
      pairs.map(([fromIdx, toIdx]) =>
        blockTask(taskListId, taskIds[fromIdx], taskIds[toIdx]),
      ),
    );

    const t0 = await getTask(taskListId, taskIds[0]);
    const t3 = await getTask(taskListId, taskIds[3]);

    assert.ok(t0);
    assert.equal(t0.blocks.length, 2);
    assert.ok(t0.blocks.includes(taskIds[1]));
    assert.ok(t0.blocks.includes(taskIds[2]));

    assert.ok(t3);
    assert.equal(t3.blockedBy.length, 2);
    assert.ok(t3.blockedBy.includes(taskIds[1]));
    assert.ok(t3.blockedBy.includes(taskIds[2]));
    assert.equal(t3.blocks.length, 2);
    assert.ok(t3.blocks.includes(taskIds[4]));
    assert.ok(t3.blocks.includes(taskIds[5]));
  } finally {
    restoreHome();
    await rmRetry(tmpDir);
  }
});
