/**
 * Distill a short routing card from skill frontmatter + body so listing and
 * retrieval never fall back to copyright headers or step titles.
 */

import type { Skill, SkillRoutingCard, RoutingCardSource } from "../../types/types.js";
import { extractFallbackDescription } from "./parseFrontmatter.js";

export type { SkillRoutingCard, RoutingCardSource };

const MIN_PURPOSE = 40;

function looksLikeJunk(text: string): boolean {
  const t = text.trim();
  if (t.length < 12) return true;
  if (/copyright/i.test(t)) return true;
  if (/unauthorized copying/i.test(t)) return true;
  if (t.startsWith("<!--")) return true;
  if (/^\*\*Step\s+\d+/i.test(t)) return true;
  return false;
}

function extractSection(body: string, headings: RegExp): string {
  const lines = body.split(/\r?\n/);
  let capturing = false;
  const buf: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (/^#{1,3}\s+/.test(line)) {
      if (capturing) break;
      capturing = headings.test(line);
      continue;
    }
    if (capturing) {
      if (!line) {
        if (buf.length > 0) break;
        continue;
      }
      buf.push(line.replace(/^[-*]\s+/, "").replace(/\*\*/g, ""));
    }
  }
  return buf.join(" ").replace(/\s+/g, " ").trim();
}

function extractWhenNot(body: string): string {
  const fromSection = extractSection(body, /when not to use|do not use|don't use|不要/i);
  if (fromSection) return fromSection;
  const m = body.match(/do not use[^.]*\./i);
  return m?.[0]?.replace(/\s+/g, " ").trim() ?? "";
}

export function distillRoutingCard(skill: Pick<Skill, "name" | "description" | "whenToUse" | "body">): SkillRoutingCard {
  const whenToUse = (skill.whenToUse ?? extractSection(skill.body, /when to use/i)).trim();
  const whenNotToUse = extractWhenNot(skill.body);
  let purpose = (skill.description ?? "").trim();
  let source: RoutingCardSource = "frontmatter";

  if (!purpose || looksLikeJunk(purpose)) {
    const fromWhen = whenToUse;
    const fromBody = extractFallbackDescription(skill.body);
    if (fromWhen && !looksLikeJunk(fromWhen)) {
      purpose = fromWhen;
      source = "body";
    } else if (fromBody && !looksLikeJunk(fromBody)) {
      purpose = fromBody;
      source = "distilled";
    } else {
      purpose = "";
      source = "unroutable";
    }
  }

  if (purpose.length < MIN_PURPOSE && source !== "unroutable") {
    const extra = whenToUse && whenToUse !== purpose ? whenToUse : extractFallbackDescription(skill.body);
    if (extra && !looksLikeJunk(extra)) {
      purpose = `${purpose} ${extra}`.trim();
      if (source === "frontmatter") source = "distilled";
    }
  }

  if (!purpose || looksLikeJunk(purpose) || purpose.toLowerCase() === skill.name.toLowerCase()) {
    source = "unroutable";
    purpose = purpose || skill.name;
  }

  return {
    purpose: purpose.slice(0, 400),
    whenToUse,
    whenNotToUse,
    inputs: [],
    stack: "",
    source,
  };
}

export function applyRoutingCard<T extends Skill>(skill: T): T {
  const routingCard = distillRoutingCard(skill);
  const description =
    routingCard.source === "unroutable"
      ? skill.description
      : routingCard.purpose;
  return { ...skill, routingCard, description };
}
