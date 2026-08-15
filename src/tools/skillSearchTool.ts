/**
 * SkillSearch tool for Easy Agent.
 *
 * Allows agents to actively search and discover skills across the library,
 * inspect scientific contracts, and audit gated-out tools with explicit reasons.
 */

import type { Tool, ToolContext, ToolResult } from "./Tool.js";
import { getAllUserInvocableSkills, getSkillsByGroups } from "../services/skills/registry.js";
import { auditChannel } from "../services/skills/auditChannel.js";
import type { Skill } from "../types/types.js";

export interface SkillSearchInput {
  query: string;
  group?: string;
  showGated?: boolean;
}

function scoreSkill(skill: Skill, tokens: string[]): number {
  let score = 0;
  const nameLower = skill.name.toLowerCase();
  const descLower = skill.description.toLowerCase();
  const whenLower = (skill.whenToUse ?? "").toLowerCase();

  for (const token of tokens) {
    if (!token) continue;
    if (nameLower === token) score += 20;
    else if (nameLower.includes(token)) score += 10;

    if (whenLower.includes(token)) score += 5;
    if (descLower.includes(token)) score += 2;
  }
  return score;
}

export function createSkillSearchTool(authorizedGroups?: string[]): Tool {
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
      const queryStr =
        typeof input["query"] === "string" ? input["query"].trim().toLowerCase() : "";
      const groupStr = typeof input["group"] === "string" ? input["group"].trim() : undefined;
      const showGated = Boolean(input["showGated"] ?? input["show_gated"]);

      const tokens = queryStr.split(/\s+/).filter(Boolean);

      let pool: Skill[];
      if (authorizedGroups && authorizedGroups.length > 0) {
        pool = getSkillsByGroups(authorizedGroups);
      } else if (groupStr) {
        pool = getSkillsByGroups([groupStr]);
      } else {
        pool = getAllUserInvocableSkills();
      }

      const scored = pool
        .map((skill) => ({ skill, score: scoreSkill(skill, tokens) }))
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 10);

      const outputLines: string[] = [];

      if (scored.length === 0) {
        outputLines.push(`No skills found matching query: "${queryStr}".`);
      } else {
        outputLines.push(`Found ${scored.length} matching skills:`);
        for (const { skill } of scored) {
          const statusTag = skill.preconditionStatus === "unverified" ? " [⚠️ unverified]" : "";
          const provenanceTag = skill.pluginId
            ? `[Plugin: ${skill.pluginId}] `
            : `[${skill.source === "project" ? "Built-in" : skill.source}] `;
          outputLines.push(`- ${provenanceTag}${skill.name}${statusTag}: ${skill.description}`);
          if (skill.preconditions?.accepts) {
            const acc = skill.preconditions.accepts;
            const ligandStr = acc.ligand ? `ligand: [${acc.ligand.join(", ")}]` : "";
            const receptorStr = acc.receptor ? `receptor: [${acc.receptor.join(", ")}]` : "";
            outputLines.push(
              `  [Contract: ${[ligandStr, receptorStr].filter(Boolean).join(" | ")}]`,
            );
          }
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
