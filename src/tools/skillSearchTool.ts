/**
 * SkillSearch tool for Easy Agent.
 *
 * Allows agents to actively search and discover skills across the library,
 * inspect scientific contracts, and audit gated-out tools with explicit reasons.
 */

import { z } from "zod";
import type { Tool, ToolContext, ToolResult } from "./Tool.js";
import {
  getAllUserInvocableSkills,
  getGlobalSkills,
  getSkillsByGroups,
} from "../services/skills/registry.js";
import { auditChannel } from "../services/skills/auditChannel.js";
import type { Skill } from "../types/types.js";
import { parseToolInput } from "./validation.js";
import { retrieveSkills, scoreSkillBagOfWords } from "../services/skills/retrieve.js";
import { expandWithContrast, formatContrastTable } from "../services/skills/contrast.js";
import { getAllAgents } from "../agents/registry.js";

export const SkillSearchInputSchema = z.object({
  query: z.string().min(1, "query is required"),
  group: z.string().optional(),
  showGated: z.boolean().optional(),
  show_gated: z.boolean().optional(),
});
export type SkillSearchInput = z.infer<typeof SkillSearchInputSchema>;

export function scoreSkill(skill: Skill, tokens: string[]): number {
  return scoreSkillBagOfWords(skill, tokens);
}

export interface SkillSearchToolOptions {
  /** Restrict the pool to global (ungrouped) skills and, if requested, expert catalog. */
  globalOnly?: boolean;
  /** Per-turn working set. When set, search never leaves this pool. */
  pool?: Skill[];
  /** Max hits returned (clamped to the access cap). */
  maxResults?: number;
}

export function createSkillSearchTool(
  authorizedGroups?: string[],
  options: SkillSearchToolOptions = {},
): Tool {
  return {
    name: "SkillSearch",
    description:
      "Search the skills catalog by keywords to discover available tools and check scientific validity contracts. Set showGated: true to inspect tools excluded by the type-checker.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search keywords (e.g. 'docking', 'covalent', 'blast', 'rmsd').",
        },
        group: {
          type: "string",
          description: "Optional skill group filter (e.g. 'docking', 'scientific').",
        },
        showGated: {
          type: "boolean",
          description:
            "If true, includes tools filtered out by type-gating along with rejection reasons.",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },

    async call(input: Record<string, unknown>, _context: ToolContext): Promise<ToolResult> {
      const parsed = parseToolInput(SkillSearchInputSchema, input);
      if (!parsed.ok) return parsed.result;

      const queryStr = parsed.data.query.trim().toLowerCase();
      const groupStr = parsed.data.group?.trim();
      const showGated = Boolean(parsed.data.showGated ?? parsed.data.show_gated);

      const tokens = queryStr.split(/\s+/).filter(Boolean);

      let pool: Skill[];
      if (options.pool) {
        pool = options.pool;
      } else if (options.globalOnly) {
        pool = getGlobalSkills();
      } else if (authorizedGroups && authorizedGroups.length > 0) {
        pool = getSkillsByGroups(authorizedGroups);
      } else if (groupStr) {
        pool = getSkillsByGroups([groupStr]);
      } else {
        pool = getAllUserInvocableSkills();
      }

      const maxResults = Math.min(options.maxResults ?? 10, pool.length || 10);
      const retrieved = retrieveSkills(pool, queryStr, maxResults);
      const expanded = expandWithContrast(
        retrieved.map((h) => h.skill),
        pool,
      );
      const scored = expanded.map((skill) => {
        const hit = retrieved.find((h) => (h.skill.skillId ?? h.skill.name) === (skill.skillId ?? skill.name));
        return { skill, score: hit?.score ?? 1 };
      });

      const outputLines: string[] = [];

      if (options.globalOnly) {
        const agents = getAllAgents().filter((a) => a.skillGroups && a.skillGroups.length > 0);
        const agentHits = agents.filter((a) => {
          const blob = `${a.agentType} ${a.whenToUse} ${(a.skillGroups ?? []).join(" ")}`.toLowerCase();
          return tokens.some((t) => blob.includes(t));
        });
        if (agentHits.length > 0) {
          outputLines.push("Matching expert agents (delegate with the Agent tool):");
          for (const a of agentHits.slice(0, 5)) {
            outputLines.push(`- ${a.agentType}: ${a.whenToUse}`);
          }
          outputLines.push("");
        }
      }

      if (scored.length === 0) {
        outputLines.push(`No skills found matching query: "${queryStr}".`);
      } else {
        outputLines.push(`Found ${scored.length} matching skills:`);
        for (const { skill } of scored) {
          const statusTag = skill.preconditionStatus === "unverified" ? " [⚠️ unverified]" : "";
          const provenanceTag = skill.pluginId
            ? `[Plugin: ${skill.pluginId}] `
            : `[${skill.source === "project" ? "Built-in" : skill.source}] `;
          const label = skill.skillId ?? skill.name;
          outputLines.push(`- ${provenanceTag}${label}${statusTag}: ${skill.description}`);
          if (skill.preconditions?.accepts) {
            const acc = skill.preconditions.accepts;
            const ligandStr = acc.ligand ? `ligand: [${acc.ligand.join(", ")}]` : "";
            const receptorStr = acc.receptor ? `receptor: [${acc.receptor.join(", ")}]` : "";
            outputLines.push(
              `  [Contract: ${[ligandStr, receptorStr].filter(Boolean).join(" | ")}]`,
            );
          }
        }
        const contrast = formatContrastTable(scored.map((s) => s.skill.name));
        if (contrast) {
          outputLines.push("");
          outputLines.push(contrast);
        }
      }

      if (showGated) {
        outputLines.push("");
        outputLines.push(auditChannel.formatAuditSummary());
      }

      return {
        content: outputLines.join("\n"),
      };
    },

    isReadOnly(): boolean {
      return true;
    },

    isEnabled(): boolean {
      return true;
    },
  };
}

export const skillSearchTool = createSkillSearchTool();
