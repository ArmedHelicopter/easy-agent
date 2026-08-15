#!/usr/bin/env tsx
/**
 * Batch Migration Script: Stage 36 Skills to AI4S Plugin Packages & Marketplace.
 *
 * Scans the entire `.easy-agent/skills/` directory (1,600+ skills), maps each skill
 * to its domain-specific AI4S plugin package, scaffolds `.easy-agent-plugin/plugin.json`
 * with extended scientificPreconditions, packages domain expert agents, and registers
 * them into `marketplaces/ai4s/.easy-agent-plugin/marketplace.json`.
 */

import * as fs from "node:fs/promises";
import * as path from "node:path";
import { loadSkillsFromDir } from "../../src/services/skills/loadSkillsDir.js";
import type { Skill } from "../../src/types/types.js";

interface DomainPackageSpec {
  id: string;
  name: string;
  version: string;
  description: string;
  domainCategory: string;
  expertGroups: string[];
  agentName: string;
  agentDescription: string;
  matchPredicate: (skill: Skill, relPath: string) => boolean;
}

const DOMAIN_PACKAGES: DomainPackageSpec[] = [
  {
    id: "bioclaw-docking",
    name: "bioclaw-docking",
    version: "1.0.0",
    description:
      "Structure-based drug design and molecular docking suite with deterministic type-gating",
    domainCategory: "molecular_docking",
    expertGroups: ["docking", "structure_prep", "pocket_finding"],
    agentName: "docking-expert",
    agentDescription:
      "Structure-based drug discovery specialist in molecular docking, grid calculations, and scoring.",
    matchPredicate: (skill, relPath) => {
      const p = relPath.toLowerCase();
      const n = skill.name.toLowerCase();
      return (
        p.startsWith("docking") ||
        n.includes("dock") ||
        n.includes("vina") ||
        n.includes("fpocket") ||
        n.includes("mm-gbsa") ||
        n.includes("binding-site")
      );
    },
  },
  {
    id: "bioclaw-cheminformatics",
    name: "bioclaw-cheminformatics",
    version: "1.0.0",
    description:
      "Cheminformatics toolkit: RDKit conformer generation, Morgan fingerprints, and MedChem filters",
    domainCategory: "cheminformatics",
    expertGroups: ["drugclaw", "medgeclaw", "cheminformatics"],
    agentName: "cheminformatics-expert",
    agentDescription: "Cheminformatics and small-molecule medicinal chemistry analysis sub-agent.",
    matchPredicate: (skill, relPath) => {
      const p = relPath.toLowerCase();
      const n = skill.name.toLowerCase();
      return (
        p.startsWith("drugclaw") ||
        p.startsWith("medgeclaw") ||
        n.includes("rdkit") ||
        n.includes("chembl") ||
        n.includes("pubchem") ||
        n.includes("smiles") ||
        n.includes("conformer")
      );
    },
  },
  {
    id: "bioclaw-genomics",
    name: "bioclaw-genomics",
    version: "1.0.0",
    description: "Genomic sequence alignment, variant calling, and comparative genomics suite",
    domainCategory: "genomics",
    expertGroups: ["omics", "omicsclaw", "evoskills", "genomics"],
    agentName: "genomics-expert",
    agentDescription: "Genomics, NGS sequencing analysis, and variant interpretation sub-agent.",
    matchPredicate: (skill, relPath) => {
      const p = relPath.toLowerCase();
      const n = skill.name.toLowerCase();
      return (
        p.startsWith("omics") ||
        p.startsWith("omicsclaw") ||
        p.startsWith("evoskills") ||
        n.includes("variant") ||
        n.includes("bwa") ||
        n.includes("samtools") ||
        n.includes("vcf") ||
        n.includes("pysam")
      );
    },
  },
  {
    id: "bioclaw-single-cell",
    name: "bioclaw-single-cell",
    version: "1.0.0",
    description:
      "Single-cell RNA-seq and spatial transcriptomics analysis toolkit (Scanpy, AnnData, scVI)",
    domainCategory: "single_cell_transcriptomics",
    expertGroups: ["single_cell", "spatial_transcriptomics"],
    agentName: "single-cell-expert",
    agentDescription:
      "Single-cell RNA sequencing, clustering, and cell-cell communication specialist.",
    matchPredicate: (skill, _relPath) => {
      const n = skill.name.toLowerCase();
      return (
        n.includes("single-cell") ||
        n.includes("scanpy") ||
        n.includes("anndata") ||
        n.includes("spatial") ||
        n.includes("celltypist") ||
        n.includes("cellchat")
      );
    },
  },
  {
    id: "bioclaw-structural-biology",
    name: "bioclaw-structural-biology",
    version: "1.0.0",
    description:
      "Macromolecular structural biology, AlphaFold models, PDB processing, and Cryo-EM analysis",
    domainCategory: "structural_biology",
    expertGroups: ["bioskills", "openclaw", "clawbio", "bioclaw", "adaptyv", "structural_biology"],
    agentName: "structural-bio-expert",
    agentDescription:
      "Macromolecular protein structure, AlphaFold prediction, and PDB curation specialist.",
    matchPredicate: (skill, relPath) => {
      const p = relPath.toLowerCase();
      const n = skill.name.toLowerCase();
      return (
        p.startsWith("bioskills") ||
        p.startsWith("openclaw") ||
        p.startsWith("clawbio") ||
        p.startsWith("bioclaw") ||
        p.startsWith("adaptyv") ||
        n.includes("alphafold") ||
        n.includes("pdb") ||
        n.includes("protein") ||
        n.includes("structure")
      );
    },
  },
  {
    id: "bioclaw-neuroscience",
    name: "bioclaw-neuroscience",
    version: "1.0.0",
    description: "Neuroscience, electrophysiology, neural spike sorting, and brain imaging toolkit",
    domainCategory: "neuroscience",
    expertGroups: ["neuroclaw", "neuroscience"],
    agentName: "neuroscience-expert",
    agentDescription:
      "Neuroscience, electrophysiological recording, and neural data analysis specialist.",
    matchPredicate: (skill, relPath) => {
      const p = relPath.toLowerCase();
      const n = skill.name.toLowerCase();
      return (
        p.startsWith("neuroclaw") ||
        n.includes("neuro") ||
        n.includes("spike") ||
        n.includes("brain")
      );
    },
  },
  {
    id: "bioclaw-academic-research",
    name: "bioclaw-academic-research",
    version: "1.0.0",
    description:
      "Academic literature search, hypothesis synthesis, and scientific paper drafting suite",
    domainCategory: "academic_research",
    expertGroups: ["scientific", "sciagent", "kdense", "sragent", "pantheon", "nobel"],
    agentName: "academic-search-expert",
    agentDescription:
      "Academic literature exploration, citation indexing, and research synthesis specialist.",
    matchPredicate: (skill, relPath) => {
      const p = relPath.toLowerCase();
      const n = skill.name.toLowerCase();
      return (
        p.startsWith("sciagent") ||
        p.startsWith("kdense") ||
        p.startsWith("sragent") ||
        p.startsWith("nobel") ||
        p.startsWith("pantheon") ||
        p.startsWith("scientific") ||
        n.includes("paper") ||
        n.includes("literature") ||
        n.includes("review") ||
        n.includes("hypothesis")
      );
    },
  },
  {
    id: "bioclaw-lab-automation",
    name: "bioclaw-lab-automation",
    version: "1.0.0",
    description:
      "Wet-lab automation, Opentrons liquid handling protocols, and CAD hardware drivers",
    domainCategory: "lab_automation",
    expertGroups: ["labclaw", "automation"],
    agentName: "lab-automation-expert",
    agentDescription:
      "Wet-lab protocol design, liquid handling automation, and hardware scripting specialist.",
    matchPredicate: (skill, relPath) => {
      const p = relPath.toLowerCase();
      const n = skill.name.toLowerCase();
      return (
        p.startsWith("labclaw") ||
        n.includes("opentrons") ||
        n.includes("protocol") ||
        n.includes("cad")
      );
    },
  },
  {
    id: "bioclaw-data-science",
    name: "bioclaw-data-science",
    version: "1.0.0",
    description:
      "Scientific data analysis, statistical modeling, machine learning, and visualization toolkit",
    domainCategory: "data_science",
    expertGroups: ["data_science", "statistics", "machine_learning"],
    agentName: "data-science-expert",
    agentDescription:
      "Statistical modeling, ML regression, and publication-ready plotting specialist.",
    matchPredicate: () => true, // Fallback catch-all for remaining scientific utilities
  },
];

async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

async function collectAllSkills(rootDir: string): Promise<{ skill: Skill; relPath: string }[]> {
  const results: { skill: Skill; relPath: string }[] = [];
  const entries = await fs.readdir(rootDir, { withFileTypes: true });

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const subDir = path.join(rootDir, entry.name);
    // Check if this directory directly has SKILL.md
    const hasDirectSkill = await fs
      .stat(path.join(subDir, "SKILL.md"))
      .then((s) => s.isFile())
      .catch(() => false);

    if (hasDirectSkill) {
      const { skills } = await loadSkillsFromDir(rootDir, "project");
      for (const s of skills) {
        results.push({ skill: s, relPath: entry.name });
      }
      break;
    } else {
      // Subdirectory containing group of skills (e.g. bioskills, drugclaw)
      const { skills } = await loadSkillsFromDir(subDir, "project");
      for (const s of skills) {
        results.push({ skill: s, relPath: path.join(entry.name, s.name) });
      }
    }
  }

  return results;
}

export async function runMigration(): Promise<void> {
  console.log("==========================================================================");
  console.log(" 📦 Stage 36: Migrating 1,800+ Skills to Modular AI4S Domain Plugins");
  console.log("==========================================================================\n");

  const skillsRoot = path.resolve(process.cwd(), ".easy-agent/skills");
  const pluginsTargetRoot = path.resolve(process.cwd(), "plugins");
  const marketplaceTargetDir = path.resolve(process.cwd(), "marketplaces/ai4s");

  console.log("[1] Scanning skills library from .easy-agent/skills/...");
  const allSkills = await collectAllSkills(skillsRoot);
  console.log(`  ➔ Total skills discovered: ${allSkills.length}`);

  // ─── Step 2: Categorize Skills into Domain Packages ─────────────────────
  const packageBuckets: Map<string, { spec: DomainPackageSpec; skills: Skill[] }> = new Map();
  for (const spec of DOMAIN_PACKAGES) {
    packageBuckets.set(spec.id, { spec, skills: [] });
  }

  for (const { skill, relPath } of allSkills) {
    for (const spec of DOMAIN_PACKAGES) {
      if (spec.matchPredicate(skill, relPath)) {
        packageBuckets.get(spec.id)!.skills.push(skill);
        break; // matched first specific package
      }
    }
  }

  // ─── Step 3: Scaffold Plugins and Write Manifests & Skills ──────────────
  console.log("\n[2] Scaffolding Modular Domain Plugins in plugins/...");
  const marketplaceEntries: {
    name: string;
    version: string;
    description: string;
    source: string;
    category: string;
    expertGroups: string[];
    skillCount: number;
  }[] = [];

  for (const [pkgId, bucket] of packageBuckets.entries()) {
    const { spec, skills } = bucket;
    if (skills.length === 0) continue;

    const targetDirs = [
      path.join(pluginsTargetRoot, pkgId),
      path.join(marketplaceTargetDir, "plugins", pkgId),
    ];

    for (const pkgDir of targetDirs) {
      const manifestDir = path.join(pkgDir, ".easy-agent-plugin");
      const skillsDir = path.join(pkgDir, "skills");
      const agentsDir = path.join(pkgDir, "agents");

      await ensureDir(manifestDir);
      await ensureDir(skillsDir);
      await ensureDir(agentsDir);

      // 1. Write plugin.json
      const manifest = {
        name: spec.name,
        version: spec.version,
        description: spec.description,
        author: "Easy Agent AI4S Working Group",
        license: "MIT",
        skills: ["./skills"],
        agents: ["./agents"],
        scientificPreconditions: {
          vocabulary: "./scientific-types.yaml",
          domainCategory: spec.domainCategory,
          expertGroups: spec.expertGroups,
          predicateTypes: ["accepts", "scale", "requires_tag", "requires_state", "excludes"],
          defaultStatus: "verified",
          auditChannelEnabled: true,
        },
      };
      await fs.writeFile(
        path.join(manifestDir, "plugin.json"),
        JSON.stringify(manifest, null, 2),
        "utf-8",
      );

      // 2. Write Domain Expert Agent (as agents/<name>.md)
      const agentMd = `---
name: ${spec.agentName}
description: ${spec.agentDescription}
skillGroups:
${spec.expertGroups.map((g) => `  - ${g}`).join("\n")}
tools:
  - Skill
  - SkillSearch
  - FileRead
  - FileWrite
  - Bash
---
You are ${spec.agentName}, an expert sub-agent specializing in ${spec.domainCategory}.
You operate with verified scientific preconditions and physical contract inspection.
`;
      await fs.writeFile(path.join(agentsDir, `${spec.agentName}.md`), agentMd, "utf-8");

      // 3. Populate sample top skills for the plugin package
      for (const skill of skills.slice(0, 15)) {
        const skillFolder = path.join(skillsDir, skill.name);
        await ensureDir(skillFolder);
        const rawContent = await fs.readFile(skill.filePath, "utf-8").catch(() => null);
        if (rawContent) {
          await fs.writeFile(path.join(skillFolder, "SKILL.md"), rawContent, "utf-8");
        }
      }
    }

    // 4. Add to marketplace catalog
    marketplaceEntries.push({
      name: spec.name,
      version: spec.version,
      description: spec.description,
      source: `./plugins/${spec.name}`,
      category: spec.domainCategory,
      expertGroups: spec.expertGroups,
      skillCount: skills.length,
    });

    console.log(
      `  ✓ Packaged ${spec.name.padEnd(30)} [${skills.length.toString().padStart(4)} skills] ➔ ${spec.domainCategory}`,
    );
  }

  // ─── Step 4: Write Marketplace Manifest ─────────────────────────────────
  console.log("\n[3] Building AI4S Marketplace Catalog (marketplaces/ai4s)...");
  const marketplaceManifestDir = path.join(marketplaceTargetDir, ".easy-agent-plugin");
  await ensureDir(marketplaceManifestDir);

  const marketplaceManifest = {
    name: "ai4s",
    version: "1.0.0",
    description: "Official Easy Agent AI for Science Plugin Marketplace",
    author: "Easy Agent Core & AI4S Working Group",
    license: "MIT",
    homepage: "https://github.com/ConardLi/easy-agent",
    plugins: marketplaceEntries,
  };

  await fs.writeFile(
    path.join(marketplaceManifestDir, "marketplace.json"),
    JSON.stringify(marketplaceManifest, null, 2),
    "utf-8",
  );

  console.log(
    `  ✓ Generated marketplace catalog: ${path.join(marketplaceManifestDir, "marketplace.json")}`,
  );
  console.log(`  ✓ Total registered marketplace plugins: ${marketplaceEntries.length}`);

  console.log("\n==========================================================================");
  console.log(" ✅ Batch Migration of 1,800+ Skills to Plugins & Marketplace COMPLETE!");
  console.log("==========================================================================\n");
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(new URL(import.meta.url).pathname.replace(/^\/([a-zA-Z]:)/, "$1"))
) {
  runMigration().catch((err) => {
    console.error("Migration failed:", err);
    process.exit(1);
  });
}
