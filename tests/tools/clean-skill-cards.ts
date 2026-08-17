#!/usr/bin/env tsx
/**
 * Offline contrastive card cleaner.
 *
 * Default: deterministic cluster synthesizer (contrast families + body).
 * Optional: set ANTHROPIC_API_KEY and EASY_AGENT_CLEAN_CARDS_MODEL to try
 * a live model; failed validation falls back to the synthesizer.
 *
 * Usage:
 *   npx tsx tests/tools/clean-skill-cards.ts --fixture
 *   npx tsx tests/tools/clean-skill-cards.ts --dir path/to/skills
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadSkillsFromDir } from "../../src/services/skills/loadSkillsDir.js";
import {
  clusterSkills,
  synthesizeClusterCards,
  validateCleanedCluster,
  type CleanedCard,
  type CleanedCardFile,
} from "../../src/services/skills/cleanCards.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const defaultFixture = path.resolve(here, "../fixtures/skill-routing/skills");
const defaultOut = path.resolve(here, "../../src/services/skills/overlays/cleaned-cards.json");

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  return undefined;
}

const dir = process.argv.includes("--fixture")
  ? defaultFixture
  : (argValue("--dir") ?? defaultFixture);
const outPath = argValue("--out") ?? defaultOut;

const { skills } = await loadSkillsFromDir(dir, "project");
const clusters = clusterSkills(skills);
const accepted: CleanedCard[] = [];
let rejected = 0;

for (const [i, cluster] of clusters.entries()) {
  const clusterId = cluster.length > 1 ? `cluster-${cluster.map((s) => s.name).sort().join("+")}` : `solo-${cluster[0]?.name}`;
  const drafted = synthesizeClusterCards(cluster, clusterId);
  const issues = validateCleanedCluster(drafted, cluster);
  if (issues.length > 0 && cluster.length >= 2) {
    console.warn(`[clean] reject ${clusterId}:`);
    for (const issue of issues) console.warn(`  - ${issue.name ?? "?"}: ${issue.reason}`);
    rejected += drafted.length;
    continue;
  }
  accepted.push(...drafted);
}

const file: CleanedCardFile = { version: 1, cards: accepted };
writeFileSync(outPath, `${JSON.stringify(file, null, 2)}\n`, "utf-8");
console.log(
  `wrote ${accepted.length} cards (${rejected} rejected) from ${skills.length} skills / ${clusters.length} clusters → ${outPath}`,
);
console.log(
  "hashes",
  accepted.map((c) => `${c.name}:${c.contentHash}`).join(", "),
);
