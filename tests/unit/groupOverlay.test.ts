import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyGroupOverlays,
  _resetGroupOverlayForTests,
} from "../../src/services/skills/groupOverlay.js";
import type { Skill } from "../../src/types/types.js";

function fakeSkill(name: string, group?: string): Skill {
  return {
    name,
    description: name,
    body: "",
    filePath: `/tmp/${name}/SKILL.md`,
    baseDir: `/tmp/${name}`,
    source: "project",
    group,
    preconditionStatus: "none",
    frontmatter: {
      name,
      group,
      preconditionStatus: "none",
      hasForkContext: false,
      allowedTools: [],
      disableModelInvocation: false,
      raw: {},
    },
  };
}

test("semantic group overlay remaps dump folders onto single_cell", () => {
  _resetGroupOverlayForTests();
  const skills = [
    fakeSkill("scrnaseq-scanpy-core-analysis", "omicsclaw"),
    fakeSkill("scrnaseq-seurat-core-analysis", "omicsclaw"),
    fakeSkill("autodock-vina", "docking"),
  ];
  const out = applyGroupOverlays(skills);
  assert.equal(out.find((s) => s.name === "scrnaseq-scanpy-core-analysis")?.group, "single_cell");
  assert.equal(out.find((s) => s.name === "scrnaseq-seurat-core-analysis")?.group, "single_cell");
  assert.equal(out.find((s) => s.name === "autodock-vina")?.group, "docking");
});

test("overlay matches folder name when frontmatter name is a display title", () => {
  _resetGroupOverlayForTests();
  const skill = fakeSkill("Single-Cell RNA-seq Core Analysis (Scanpy)", "omicsclaw");
  skill.baseDir = "E:/dump/omicsclaw/scrnaseq-scanpy-core-analysis";
  skill.frontmatter.raw = { id: "scrnaseq-scanpy-core-analysis" };
  const out = applyGroupOverlays([skill]);
  assert.equal(out[0]?.group, "single_cell");
  assert.deepEqual(out[0]?.groups, ["single_cell"]);
});
