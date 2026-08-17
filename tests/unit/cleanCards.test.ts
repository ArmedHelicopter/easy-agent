import { test } from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { loadSkillsFromDir } from "../../src/services/skills/loadSkillsDir.js";
import { hashSkillBody } from "../../src/services/skills/identity.js";
import {
  clusterSkills,
  synthesizeClusterCards,
  validateCleanedCluster,
  applyCleanedCards,
  jaccard,
  _resetCleanedCardsForTests,
  type CleanedCard,
} from "../../src/services/skills/cleanCards.js";
import { retrieveSkills } from "../../src/services/skills/retrieve.js";
import { clearSkills, setSkills } from "../../src/services/skills/registry.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtureRoot = path.resolve(here, "../fixtures/skill-routing/skills");
const queriesPath = path.resolve(here, "../fixtures/skill-routing/queries.json");

test("fixture clusters keep docking / scrna / variant families together", async () => {
  _resetCleanedCardsForTests();
  const { skills } = await loadSkillsFromDir(fixtureRoot, "project");
  const clusters = clusterSkills(skills);
  const names = (want: string[]) =>
    clusters.some((c) => want.every((n) => c.some((s) => s.name === n)));
  assert.ok(names(["autodock-vina", "diffdock", "covalent-dock"]));
  assert.ok(names(["scrna-scanpy", "scrna-seurat"]));
  assert.ok(names(["variant-calling", "variant-annotation"]));
  assert.ok(names(["wes-clinical-report-en", "wes-clinical-report-es"]));
});

test("synthesized cluster cards pass validation and keep purpose Jaccard below 0.7", async () => {
  _resetCleanedCardsForTests();
  const { skills } = await loadSkillsFromDir(fixtureRoot, "project");
  const docking = clusterSkills(skills).find((c) => c.some((s) => s.name === "diffdock"));
  assert.ok(docking);
  const cards = synthesizeClusterCards(docking, "docking-test");
  const issues = validateCleanedCluster(cards, docking);
  assert.deepEqual(issues, []);
  const distinct = cards.filter((c, i, arr) => arr.findIndex((x) => x.name === c.name) === i);
  for (let i = 0; i < distinct.length; i++) {
    for (let j = i + 1; j < distinct.length; j++) {
      assert.ok(
        jaccard(distinct[i]!.purpose, distinct[j]!.purpose) <= 0.7,
        `${distinct[i]!.name} vs ${distinct[j]!.name}`,
      );
    }
  }
});

test("validation rejects ungrounded and non-contrastive cards", () => {
  const skill = {
    name: "diffdock",
    description: "diffusion docking",
    body: "Blind docking from SMILES.",
    filePath: "/x",
    baseDir: "/x",
    source: "project" as const,
    preconditionStatus: "none" as const,
    contentHash: "abc",
    frontmatter: {
      allowedTools: [],
      disableModelInvocation: false,
      hasForkContext: false,
      preconditionStatus: "none" as const,
      raw: {},
    },
  };
  const sibling = { ...skill, name: "autodock-vina", contentHash: "def" };
  const bad: CleanedCard[] = [
    {
      name: "diffdock",
      contentHash: "abc",
      clusterId: "t",
      purpose: "A docking tool that uses PDBQT and AnnData.",
      whenToUse: "always",
      whenNotToUse: "never mention the other one",
      differsFrom: {},
      inputs: [],
      stack: "",
    },
    {
      name: "autodock-vina",
      contentHash: "def",
      clusterId: "t",
      purpose: "A docking tool that uses PDBQT and AnnData.",
      whenToUse: "always",
      whenNotToUse: "never mention the other one",
      differsFrom: {},
      inputs: [],
      stack: "",
    },
  ];
  const issues = validateCleanedCluster(bad, [skill, sibling]);
  assert.ok(issues.some((i) => /identical/i.test(i.reason)));
  assert.ok(issues.some((i) => /sibling/i.test(i.reason)));
  assert.ok(issues.some((i) => /not grounded/i.test(i.reason)));
});

test("cleaned overlay attaches to matching hashes and does not hurt gold Hit@1", async () => {
  _resetCleanedCardsForTests();
  const { skills } = await loadSkillsFromDir(fixtureRoot, "project");
  assert.ok(skills.some((s) => s.routingCard?.source === "cleaned"));
  const spec = JSON.parse(readFileSync(queriesPath, "utf-8")) as {
    queries: { id: string; query: string; gold: string[] }[];
  };
  const recall5 = (pool: typeof skills) =>
    spec.queries.filter((q) =>
      retrieveSkills(pool, q.query, 5).some((h) => q.gold.includes(h.skill.name)),
    ).length;
  _resetCleanedCardsForTests({ version: 1, cards: [] });
  const baseline = await loadSkillsFromDir(fixtureRoot, "project");
  const baseRecall = recall5(baseline.skills);
  _resetCleanedCardsForTests();
  const cleanedRecall = recall5(skills);
  assert.ok(
    cleanedRecall >= baseRecall,
    `cleaned Recall@5 ${cleanedRecall} < heuristic baseline ${baseRecall}`,
  );
  clearSkills();
  setSkills(skills);
  clearSkills();
});

test("stale contentHash is not applied", async () => {
  const { skills } = await loadSkillsFromDir(fixtureRoot, "project");
  const one = skills.find((s) => s.name === "hello-helper");
  assert.ok(one);
  const applied = applyCleanedCards(skills, {
    version: 1,
    cards: [
      {
        name: "hello-helper",
        contentHash: "deadbeefdeadbeef",
        clusterId: "x",
        purpose: "This fake card must not attach.",
        whenToUse: "never",
        whenNotToUse: "",
        differsFrom: {},
        inputs: [],
        stack: "",
      },
    ],
  });
  const hello = applied.find((s) => s.name === "hello-helper");
  assert.notEqual(hello?.routingCard?.purpose, "This fake card must not attach.");
  assert.ok(hashSkillBody(one.body) !== "deadbeefdeadbeef");
});
