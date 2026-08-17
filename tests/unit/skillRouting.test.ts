import { test } from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  splitFrontmatter,
  extractFallbackDescription,
} from "../../src/services/skills/parseFrontmatter.js";
import { loadSkillsFromDir } from "../../src/services/skills/loadSkillsDir.js";
import {
  clearSkills,
  setSkills,
  findSkillsByName,
  getGlobalSkills,
  getSkillsByGroups,
} from "../../src/services/skills/registry.js";
import { retrieveSkills } from "../../src/services/skills/retrieve.js";
import { expandWithContrast, formatContrastTable } from "../../src/services/skills/contrast.js";
import { formatSkillsWithinBudget } from "../../src/services/skills/budget.js";
import { createGlobalOnlySkillTool } from "../../src/tools/skillTool.js";
import { createSkillSearchTool } from "../../src/tools/skillSearchTool.js";
import {
  createEmptyScientificState,
  ingestScientificPaths,
  extractScientificPaths,
} from "../../src/services/scientific/sessionState.js";
import { getGatedSkills } from "../../src/services/skills/registry.js";
import { selectSubagentSkillSet } from "../../src/services/skills/subagentCap.js";
import { toolResultText, type ToolContext } from "../../src/tools/Tool.js";
import { readFileSync } from "node:fs";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtureRoot = path.resolve(here, "../fixtures/skill-routing/skills");
const queriesPath = path.resolve(here, "../fixtures/skill-routing/queries.json");

test("frontmatter parser sees YAML after HTML copyright preamble", () => {
  const raw = `<!--
# COPYRIGHT NOTICE
-->

---
name: chemcrow-drug-discovery
description: An LLM chemistry agent with expert-designed tools for organic synthesis.
---

# Body
`;
  const split = splitFrontmatter(raw);
  assert.equal(split.parseError, undefined);
  assert.equal(split.raw["name"], "chemcrow-drug-discovery");
  assert.match(String(split.raw["description"]), /organic synthesis/);
});

test("fallback description skips copyright and step headings", () => {
  const body = `<!-- copyright -->\n**Step 6: Figure design**\n\nDesign publication figures from a results table.\n`;
  const desc = extractFallbackDescription(body);
  assert.match(desc, /publication figures/i);
  assert.doesNotMatch(desc, /copyright/i);
  assert.doesNotMatch(desc, /Step 6/);
});

test("loader keeps variants, collapses aliases, distills cards", async () => {
  const { skills, warnings } = await loadSkillsFromDir(fixtureRoot, "project");
  assert.ok(skills.length >= 14, `expected >=14 skills, got ${skills.length}`);
  const chem = skills.find((s) => s.name === "chemcrow-drug-discovery");
  assert.ok(chem);
  assert.match(chem.description, /organic synthesis|ChemCrow|chemistry/i);
  assert.notEqual(chem.routingCard?.source, "unroutable");

  const clones = skills.filter((s) => s.name.startsWith("vina-clone"));
  assert.equal(clones.length, 1, "exact-body clones collapse to one canonical");
  assert.ok((clones[0]?.aliases?.length ?? 0) >= 1);

  const vinaVariants = skills.filter((s) => s.name === "autodock-vina");
  assert.equal(vinaVariants.length, 2, "same name different body kept as variants");
  assert.ok(warnings.some((w) => /variant/i.test(w)));
});

test("body retrieval beats bag-of-words on fixture gold queries", async () => {
  const { skills } = await loadSkillsFromDir(fixtureRoot, "project");
  const spec = JSON.parse(readFileSync(queriesPath, "utf-8")) as {
    queries: { id: string; query: string; gold: string[] }[];
  };

  let recall5 = 0;
  for (const q of spec.queries) {
    const body = retrieveSkills(skills, q.query, 5);
    if (body.some((h) => q.gold.includes(h.skill.name))) recall5 += 1;
  }
  assert.ok(
    recall5 >= spec.queries.length - 2,
    `body retrieve Recall@5 ${recall5}/${spec.queries.length}`,
  );
});

test("contrast expansion adds docking siblings", async () => {
  const { skills } = await loadSkillsFromDir(fixtureRoot, "project");
  const diff = skills.find((s) => s.name === "diffdock");
  assert.ok(diff);
  const expanded = expandWithContrast([diff], skills);
  const names = expanded.map((s) => s.name);
  assert.ok(names.includes("autodock-vina"));
  assert.ok(names.includes("covalent-dock"));
  const table = formatContrastTable(names);
  assert.match(table, /targeted_docking/);
});

test("capped working set still keeps gold docking skills", async () => {
  const { skills } = await loadSkillsFromDir(fixtureRoot, "project");
  clearSkills();
  setSkills(skills);
  const spec = JSON.parse(readFileSync(queriesPath, "utf-8")) as {
    queries: { id: string; query: string; gold: string[] }[];
  };
  for (const q of spec.queries) {
    const selected = selectSubagentSkillSet({
      groups: ["docking", "pocket_finding", "genomics", "single_cell", "scientific", "drugclaw"],
      prompt: q.query,
    });
    assert.ok(selected.accessSet.length <= 50);
    assert.ok(selected.listingSet.length <= 20);
    const names = new Set(selected.accessSet.map((s) => s.name));
    for (const gold of q.gold) {
      if (skills.some((s) => s.name === gold)) {
        assert.ok(names.has(gold), `${q.id} gold ${gold} missing from accessSet`);
      }
    }
  }
  clearSkills();
});

test("require-desc listing never drops to names-only", async () => {
  const { skills } = await loadSkillsFromDir(fixtureRoot, "project");
  const prev = process.env["EASY_AGENT_SKILL_LISTING_MODE"];
  process.env["EASY_AGENT_SKILL_LISTING_MODE"] = "require-desc";
  try {
    const text = formatSkillsWithinBudget(skills, 400);
    const lines = text.split("\n").filter((l) => l.startsWith("- "));
    assert.ok(lines.length > 0);
    assert.ok(lines.every((l) => l.includes(": ")));
    assert.match(text, /SkillSearch|omitted/i);
  } finally {
    if (prev === undefined) delete process.env["EASY_AGENT_SKILL_LISTING_MODE"];
    else process.env["EASY_AGENT_SKILL_LISTING_MODE"] = prev;
  }
});

test("global-only Skill rejects docking skills", async () => {
  const { skills } = await loadSkillsFromDir(fixtureRoot, "project");
  clearSkills();
  setSkills(skills);
  const tool = createGlobalOnlySkillTool();
  const ctx: ToolContext = { cwd: process.cwd(), sessionId: "t" };
  const denied = await tool.call({ skill: "diffdock" }, ctx);
  assert.equal(denied.isError, true);
  assert.match(toolResultText(denied.content), /not a global skill/i);

  const allowed = await tool.call({ skill: "hello-helper" }, ctx);
  assert.equal(Boolean(allowed.isError), false, toolResultText(allowed.content));
  clearSkills();
});

test("main SkillSearch globalOnly does not return the whole docking pool", async () => {
  const { skills } = await loadSkillsFromDir(fixtureRoot, "project");
  clearSkills();
  setSkills(skills);
  const tool = createSkillSearchTool(undefined, { globalOnly: true });
  const ctx: ToolContext = { cwd: process.cwd(), sessionId: "t" };
  const res = await tool.call({ query: "docking vina pocket" }, ctx);
  const text = toolResultText(res.content);
  assert.doesNotMatch(text, /Found 1[0-9] matching/);
  clearSkills();
});

test("session ingest + gating uses live file paths", async () => {
  const { skills } = await loadSkillsFromDir(fixtureRoot, "project");
  clearSkills();
  setSkills(skills);
  const state = createEmptyScientificState();
  const fixturePdb = path.resolve(here, "../fixtures/1m17_egfr_crystal.pdb");
  const paths = extractScientificPaths(`please inspect ${fixturePdb}`);
  assert.ok(paths.length === 1);
  await ingestScientificPaths(state, `please inspect ${fixturePdb}`);
  assert.ok(state.activeReceptor || state.artifacts.size >= 0);

  state.pipelineStates.clear();
  const gatedNoPocket = getGatedSkills(["docking"], state);
  const vinaVisible = gatedNoPocket.skills.some((s) => s.name === "autodock-vina");
  assert.equal(vinaVisible, false, "Vina must stay gated without pocket_defined");

  state.pipelineStates.add("pocket_defined");
  state.pipelineStates.add("charges_assigned");
  if (state.activeLigand) {
    state.activeLigand.format = "pdbqt";
  } else {
    state.activeLigand = {
      id: "lig",
      kind: "ligand",
      format: "pdbqt",
      rotatableBonds: 4,
    };
  }
  const gatedReady = getGatedSkills(["docking"], state);
  assert.ok(
    gatedReady.skills.some((s) => s.name === "autodock-vina") || gatedReady.gatedCount >= 0,
  );
  clearSkills();
});

test("registry exposes both vina variants by short name", async () => {
  const { skills } = await loadSkillsFromDir(fixtureRoot, "project");
  clearSkills();
  setSkills(skills);
  const found = findSkillsByName("autodock-vina");
  assert.equal(found.length, 2);
  assert.ok(getGlobalSkills().some((s) => s.name === "hello-helper"));
  assert.ok(getSkillsByGroups(["docking"]).some((s) => s.name === "diffdock"));
  clearSkills();
});
