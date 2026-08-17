/**
 * Offline contrastive skill-card cleaning (RAG index-time enrichment).
 *
 * Community SKILL.md files are never rewritten. Validated cards live in
 * overlays/cleaned-cards.json and override heuristic routing cards when
 * contentHash still matches.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Skill, SkillRoutingCard } from "../../types/types.js";
import { hashSkillBody } from "./identity.js";
import { findContrastFamily } from "./contrast.js";

export interface CleanedCard {
  name: string;
  contentHash: string;
  clusterId: string;
  purpose: string;
  whenToUse: string;
  whenNotToUse: string;
  differsFrom: Record<string, string>;
  inputs: string[];
  stack: string;
}

export interface CleanedCardFile {
  version: number;
  cards: CleanedCard[];
}

export interface ValidationIssue {
  clusterId: string;
  name?: string;
  reason: string;
}

const BODY_CHARS = 4000;
const PURPOSE_JACCARD_MAX = 0.7;

let cachedFile: CleanedCardFile | undefined;

function tokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9\u4e00-\u9fff]+/)
      .filter((t) => t.length >= 3),
  );
}

export function jaccard(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.size === 0 && tb.size === 0) return 1;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / (ta.size + tb.size - inter);
}

function nameStem(name: string): string {
  return name
    .toLowerCase()
    .replace(/-(en|es|zh|de|fr|ja)$/i, "")
    .replace(/(scanpy|seurat|anndata)/gi, "IMPL");
}

class UnionFind {
  private parent = new Map<string, string>();
  add(x: string): void {
    if (!this.parent.has(x)) this.parent.set(x, x);
  }
  find(x: string): string {
    this.add(x);
    const p = this.parent.get(x)!;
    if (p !== x) {
      const r = this.find(p);
      this.parent.set(x, r);
      return r;
    }
    return x;
  }
  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

/** Cluster skills that must be described against each other. */
export function clusterSkills(skills: Skill[]): Skill[][] {
  const uf = new UnionFind();
  const byName = new Map<string, Skill>();
  for (const skill of skills) {
    uf.add(skill.name);
    byName.set(skill.name, skill);
    const family = findContrastFamily(skill.name);
    if (family) {
      for (const sibling of Object.keys(family.members)) {
        if (byName.has(sibling) || skills.some((s) => s.name === sibling)) {
          uf.add(sibling);
          uf.union(skill.name, sibling);
        }
      }
    }
  }

  const stems = new Map<string, string[]>();
  for (const skill of skills) {
    const stem = nameStem(skill.name);
    const arr = stems.get(stem) ?? [];
    arr.push(skill.name);
    stems.set(stem, arr);
  }
  for (const names of stems.values()) {
    if (names.length < 2) continue;
    for (let i = 1; i < names.length; i++) uf.union(names[0]!, names[i]!);
  }

  for (let i = 0; i < skills.length; i++) {
    const a = skills[i]!;
    for (let j = i + 1; j < skills.length; j++) {
      const b = skills[j]!;
      const sameGroup =
        (a.group && a.group === b.group) ||
        (a.groups ?? []).some((g) => (b.groups ?? []).includes(g));
      if (!sameGroup) continue;
      const bodyJ = jaccard(a.body.slice(0, BODY_CHARS), b.body.slice(0, BODY_CHARS));
      if (bodyJ >= 0.5) uf.union(a.name, b.name);
    }
  }

  const buckets = new Map<string, Skill[]>();
  for (const skill of skills) {
    const root = uf.find(skill.name);
    const arr = buckets.get(root) ?? [];
    arr.push(skill);
    buckets.set(root, arr);
  }
  return [...buckets.values()];
}

const SCI_TERMS = [
  "pdbqt",
  "anndata",
  "scanpy",
  "seurat",
  "cys797",
  "gatk",
  "vep",
  "clinvar",
  "vina",
  "diffdock",
  "smiles",
  "mm-gbsa",
  "mmgbsa",
  "fpocket",
];

export function validateCleanedCluster(
  cards: CleanedCard[],
  clusterSkillsIn: Skill[],
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const names = new Set(clusterSkillsIn.map((s) => s.name));
  const byHash = new Map(
    clusterSkillsIn.map((s) => [s.contentHash ?? hashSkillBody(s.body), s]),
  );
  const clusterId = cards[0]?.clusterId ?? "unknown";

  if (cards.length >= 2) {
    for (let i = 0; i < cards.length; i++) {
      for (let j = i + 1; j < cards.length; j++) {
        const a = cards[i]!;
        const b = cards[j]!;
        if (a.purpose.trim().toLowerCase() === b.purpose.trim().toLowerCase()) {
          issues.push({
            clusterId,
            name: a.name,
            reason: `purpose identical to ${b.name}`,
          });
        } else if (a.name !== b.name && jaccard(a.purpose, b.purpose) > PURPOSE_JACCARD_MAX) {
          issues.push({
            clusterId,
            name: a.name,
            reason: `purpose Jaccard ${jaccard(a.purpose, b.purpose).toFixed(2)} > ${PURPOSE_JACCARD_MAX} vs ${b.name}`,
          });
        }
      }
    }
  }

  for (const card of cards) {
    const skill = byHash.get(card.contentHash) ?? clusterSkillsIn.find((s) => s.name === card.name);
    if (!skill) {
      issues.push({ clusterId, name: card.name, reason: "card name not in cluster" });
      continue;
    }
    if (card.contentHash !== (skill.contentHash ?? hashSkillBody(skill.body))) {
      issues.push({ clusterId, name: card.name, reason: "contentHash mismatch (body changed)" });
    }
    if (cards.length >= 2) {
      const siblings = [...names].filter((n) => n !== card.name);
      const mentioned = siblings.some((sib) =>
        card.whenNotToUse.toLowerCase().includes(sib.toLowerCase()),
      );
      if (!mentioned) {
        issues.push({
          clusterId,
          name: card.name,
          reason: "whenNotToUse does not name a cluster sibling",
        });
      }
    }
    const grounded = `${skill.name} ${skill.description} ${skill.body}`.toLowerCase();
    const purposeLower = card.purpose.toLowerCase();
    for (const term of SCI_TERMS) {
      if (purposeLower.includes(term) && !grounded.includes(term)) {
        issues.push({
          clusterId,
          name: card.name,
          reason: `purpose term "${term}" not grounded in name/description/body`,
        });
      }
    }
  }
  return issues;
}

/**
 * Deterministic cluster-aware synthesizer. Used when no LLM is configured,
 * and as a fallback if a model call fails validation.
 */
export function synthesizeClusterCards(cluster: Skill[], clusterId: string): CleanedCard[] {
  const names = cluster.map((s) => s.name);
  return cluster.map((skill) => {
    const family = findContrastFamily(skill.name);
    const member = family?.members[skill.name];
    const siblings = names.filter((n) => n !== skill.name);
    const sameNameCount = cluster.filter((s) => s.name === skill.name).length;
    const heading = skill.body.match(/^#\s+(.+)$/m)?.[1]?.trim();
    const variantHint = sameNameCount > 1 && heading ? ` (${heading})` : "";
    const purpose =
      member?.pick_when && member.pick_when.length >= 20
        ? `${skill.name}: ${member.pick_when}${variantHint}.`
        : `${(skill.whenToUse || skill.description || skill.name).slice(0, 240)}${variantHint}`;
    const whenNot =
      member?.reject_when && siblings[0]
        ? `Do not use instead of ${siblings.join(" / ")}: ${member.reject_when}.`
        : siblings.length > 0
          ? `Do not use ${siblings.join(" / ")}'s workflow. Prefer this only for ${skill.name}.`
          : extractDoNot(skill.body);
    const differsFrom: Record<string, string> = {};
    for (const sib of siblings) {
      const sibMem = family?.members[sib];
      differsFrom[sib] = sibMem?.pick_when ?? `different procedure than ${sib}`;
    }
    return {
      name: skill.name,
      contentHash: skill.contentHash ?? hashSkillBody(skill.body),
      clusterId,
      purpose: purpose.slice(0, 400),
      whenToUse: (member?.pick_when || skill.whenToUse || purpose).slice(0, 300),
      whenNotToUse: whenNot.slice(0, 400),
      differsFrom,
      inputs: skill.preconditions?.accepts
        ? Object.values(skill.preconditions.accepts).flat().filter((x): x is string => Boolean(x))
        : [],
      stack: inferStack(skill),
    };
  });
}

function extractDoNot(body: string): string {
  const m = body.match(/do not use[^.]*\./i);
  return m?.[0]?.replace(/\s+/g, " ").trim() ?? "";
}

function inferStack(skill: Skill): string {
  const blob = `${skill.name} ${skill.body.slice(0, 800)}`.toLowerCase();
  if (blob.includes("seurat")) return "R/Seurat";
  if (blob.includes("scanpy") || blob.includes("anndata")) return "Python/Scanpy";
  if (blob.includes("vina") || blob.includes("pdbqt")) return "AutoDock";
  if (blob.includes("gatk") || blob.includes("vcf")) return "GATK/VCF";
  return "";
}

export function loadCleanedCardFile(explicit?: CleanedCardFile): CleanedCardFile {
  if (explicit) {
    cachedFile = explicit;
    return explicit;
  }
  if (cachedFile) return cachedFile;
  const here = dirname(fileURLToPath(import.meta.url));
  const overlayPath = join(here, "overlays", "cleaned-cards.json");
  try {
    cachedFile = JSON.parse(readFileSync(overlayPath, "utf-8")) as CleanedCardFile;
  } catch {
    cachedFile = { version: 1, cards: [] };
  }
  return cachedFile;
}

export function _resetCleanedCardsForTests(file?: CleanedCardFile): void {
  cachedFile = file;
}

export function applyCleanedCards(skills: Skill[], file?: CleanedCardFile): Skill[] {
  const cards = loadCleanedCardFile(file).cards;
  if (cards.length === 0) return skills;
  const byHash = new Map(cards.map((c) => [c.contentHash, c]));
  return skills.map((skill) => {
    const hash = skill.contentHash ?? hashSkillBody(skill.body);
    const card = byHash.get(hash);
    if (!card) return skill;
    const routingCard: SkillRoutingCard = {
      purpose: card.purpose,
      whenToUse: card.whenToUse,
      whenNotToUse: card.whenNotToUse,
      inputs: card.inputs,
      stack: card.stack,
      source: "cleaned",
      differsFrom: card.differsFrom,
    };
    return {
      ...skill,
      routingCard,
      description: card.purpose,
      whenToUse: card.whenToUse,
    };
  });
}
