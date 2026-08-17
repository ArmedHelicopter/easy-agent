import { test } from "node:test";
import assert from "node:assert/strict";
import { SkillDag, SkillCyclicDependencyError } from "../../src/services/skills/dag.js";
import type { Skill } from "../../src/types/types.js";

function makeSkill(name: string, dependsOn: string[] = []): Skill {
  return {
    name,
    description: `Description for ${name}`,
    filePath: `/skills/${name}/SKILL.md`,
    baseDir: `/skills/${name}`,
    source: "project",
    body: `Body of ${name}`,
    depends_on: dependsOn.length > 0 ? dependsOn : undefined,
    preconditionStatus: "none",
    frontmatter: {
      name,
      description: `Description for ${name}`,
      allowedTools: [],
      disableModelInvocation: false,
      hasForkContext: false,
      depends_on: dependsOn.length > 0 ? dependsOn : undefined,
      preconditionStatus: "none",
      raw: {},
    },
  };
}

test("SkillDag - Empty and single node graphs", () => {
  const emptyDag = SkillDag.build([]);
  assert.equal(emptyDag.getTopologicalOrder().length, 0);

  const skillA = makeSkill("skill-a");
  const singleDag = SkillDag.build([skillA]);

  assert.deepEqual(singleDag.getDirectDependencies("skill-a"), []);
  assert.deepEqual(singleDag.getTransitiveDependencies("skill-a"), []);
  assert.deepEqual(singleDag.getExecutionOrder("skill-a"), ["skill-a"]);
  assert.deepEqual(singleDag.getDependents("skill-a"), []);

  const topo = singleDag.getTopologicalOrder();
  assert.equal(topo.length, 1);
  assert.equal(topo[0].name, "skill-a");
});

test("SkillDag - Linear dependency chain A <- B <- C", () => {
  // C depends on B, B depends on A
  const skillA = makeSkill("skill-a");
  const skillB = makeSkill("skill-b", ["skill-a"]);
  const skillC = makeSkill("skill-c", ["skill-b"]);

  const dag = SkillDag.build([skillA, skillB, skillC]);

  assert.deepEqual(dag.getDirectDependencies("skill-c"), ["skill-b"]);
  assert.deepEqual(dag.getDirectDependencies("skill-b"), ["skill-a"]);
  assert.deepEqual(dag.getDirectDependencies("skill-a"), []);

  assert.deepEqual(dag.getTransitiveDependencies("skill-c"), ["skill-a", "skill-b"]);
  assert.deepEqual(dag.getTransitiveDependencies("skill-b"), ["skill-a"]);
  assert.deepEqual(dag.getTransitiveDependencies("skill-a"), []);

  assert.deepEqual(dag.getExecutionOrder("skill-c"), ["skill-a", "skill-b", "skill-c"]);
  assert.deepEqual(dag.getExecutionOrder("skill-b"), ["skill-a", "skill-b"]);
  assert.deepEqual(dag.getExecutionOrder("skill-a"), ["skill-a"]);

  const dependentsOfA = dag.getDependents("skill-a");
  assert.ok(dependentsOfA.includes("skill-b"));
  assert.ok(dependentsOfA.includes("skill-c"));

  const topoNames = dag.getTopologicalOrder().map((s) => s.name);
  assert.ok(topoNames.indexOf("skill-a") < topoNames.indexOf("skill-b"));
  assert.ok(topoNames.indexOf("skill-b") < topoNames.indexOf("skill-c"));
});

test("SkillDag - Diamond dependency graph A <- (B, C) <- D", () => {
  // D depends on B and C; both B and C depend on A
  const skillA = makeSkill("skill-a");
  const skillB = makeSkill("skill-b", ["skill-a"]);
  const skillC = makeSkill("skill-c", ["skill-a"]);
  const skillD = makeSkill("skill-d", ["skill-b", "skill-c"]);

  const dag = SkillDag.build([skillA, skillB, skillC, skillD]);

  const transD = dag.getTransitiveDependencies("skill-d");
  assert.equal(transD.length, 3);
  assert.equal(transD[0], "skill-a"); // A must come first
  assert.ok(transD.includes("skill-b"));
  assert.ok(transD.includes("skill-c"));

  const execD = dag.getExecutionOrder("skill-d");
  assert.equal(execD.length, 4);
  assert.equal(execD[0], "skill-a");
  assert.equal(execD[3], "skill-d");

  const topoNames = dag.getTopologicalOrder().map((s) => s.name);
  assert.ok(topoNames.indexOf("skill-a") < topoNames.indexOf("skill-b"));
  assert.ok(topoNames.indexOf("skill-a") < topoNames.indexOf("skill-c"));
  assert.ok(topoNames.indexOf("skill-b") < topoNames.indexOf("skill-d"));
  assert.ok(topoNames.indexOf("skill-c") < topoNames.indexOf("skill-d"));
});

test("SkillDag - Direct 2-node circular dependency throws SkillCyclicDependencyError", () => {
  const skillA = makeSkill("skill-a", ["skill-b"]);
  const skillB = makeSkill("skill-b", ["skill-a"]);

  assert.throws(
    () => {
      SkillDag.build([skillA, skillB]);
    },
    (err: unknown) => {
      assert.ok(err instanceof SkillCyclicDependencyError);
      assert.ok(err.cyclePath.length >= 3);
      assert.equal(err.cyclePath[0], err.cyclePath[err.cyclePath.length - 1]);
      assert.ok(err.message.includes("Circular skill dependency detected"));
      return true;
    },
  );
});

test("SkillDag - 3-node circular dependency A -> B -> C -> A throws", () => {
  const skillA = makeSkill("skill-a", ["skill-b"]);
  const skillB = makeSkill("skill-b", ["skill-c"]);
  const skillC = makeSkill("skill-c", ["skill-a"]);

  assert.throws(
    () => {
      SkillDag.build([skillA, skillB, skillC]);
    },
    (err: unknown) => {
      assert.ok(err instanceof SkillCyclicDependencyError);
      assert.equal(err.name, "SkillCyclicDependencyError");
      const path = err.cyclePath;
      assert.ok(path.length === 4);
      assert.equal(path[0], path[3]);
      return true;
    },
  );
});

test("SkillDag - Self-referencing cycle A -> A throws", () => {
  const skillA = makeSkill("skill-a", ["skill-a"]);

  assert.throws(
    () => {
      SkillDag.build([skillA]);
    },
    (err: unknown) => {
      assert.ok(err instanceof SkillCyclicDependencyError);
      assert.deepEqual(err.cyclePath, ["skill-a", "skill-a"]);
      return true;
    },
  );
});

test("SkillDag - validatePrerequisites checks satisfied and missing dependencies", () => {
  const skillA = makeSkill("skill-a");
  const skillB = makeSkill("skill-b", ["skill-a"]);
  const skillC = makeSkill("skill-c", ["skill-b"]);

  const dag = SkillDag.build([skillA, skillB, skillC]);

  const checkFullySatisfied = dag.validatePrerequisites("skill-c", new Set(["skill-a", "skill-b"]));
  assert.equal(checkFullySatisfied.satisfied, true);
  assert.deepEqual(checkFullySatisfied.missing, []);

  const checkPartiallyMissing = dag.validatePrerequisites("skill-c", new Set(["skill-a"]));
  assert.equal(checkPartiallyMissing.satisfied, false);
  assert.deepEqual(checkPartiallyMissing.missing, ["skill-b"]);

  const checkAllMissing = dag.validatePrerequisites("skill-c", new Set());
  assert.equal(checkAllMissing.satisfied, false);
  assert.ok(checkAllMissing.missing.includes("skill-a"));
  assert.ok(checkAllMissing.missing.includes("skill-b"));
});
