/**
 * Scientific-review hold — main-agent protocol, not type-gating.
 *
 * After a skillGroups expert finishes, the parent must send the report to
 * `scientific-reviewer` before treating the claim as settled. Physical
 * contracts stay in typeChecker / sessionScientificState; this module
 * never reads artifacts or preconditions.
 */

import { findAgent } from "../../agents/registry.js";

export const SCIENTIFIC_REVIEWER_TYPE = "scientific-reviewer";

export const UNREVIEWED_FOOTER = [
  "<scientific_review_required>",
  `This report is unreviewed. Before treating it as settled, send the original question and the report to \`${SCIENTIFIC_REVIEWER_TYPE}\`.`,
  "This hold does not replace physical type-gating.",
  "</scientific_review_required>",
].join("\n");

export interface PendingScientificReview {
  agentType: string;
  recordedAt: number;
}

const pendingBySession = new Map<string, PendingScientificReview[]>();

export function isScientificReviewerAvailable(): boolean {
  const reviewer = findAgent(SCIENTIFIC_REVIEWER_TYPE);
  return reviewer !== undefined && (reviewer.skillGroups?.length ?? 0) === 0;
}

export function isScientificExpert(def: { agentType: string; skillGroups?: string[] }): boolean {
  return (def.skillGroups?.length ?? 0) > 0 && def.agentType !== SCIENTIFIC_REVIEWER_TYPE;
}

export function listPendingScientificReviews(sessionId: string): PendingScientificReview[] {
  return [...(pendingBySession.get(sessionId) ?? [])];
}

export function clearScientificReviewProtocol(sessionId?: string): void {
  if (sessionId) pendingBySession.delete(sessionId);
  else pendingBySession.clear();
}

export function recordAgentCompletion(args: {
  sessionId: string;
  agentType: string;
  skillGroups?: string[];
  succeeded: boolean;
}): { pending: PendingScientificReview[]; footer: string } {
  const { sessionId, agentType, skillGroups, succeeded } = args;
  if (!succeeded) {
    return { pending: listPendingScientificReviews(sessionId), footer: "" };
  }

  if (agentType === SCIENTIFIC_REVIEWER_TYPE) {
    pendingBySession.delete(sessionId);
    return { pending: [], footer: "" };
  }

  if (isScientificExpert({ agentType, skillGroups }) && isScientificReviewerAvailable()) {
    const next = [
      ...(pendingBySession.get(sessionId) ?? []),
      { agentType, recordedAt: Date.now() },
    ];
    pendingBySession.set(sessionId, next);
    return { pending: [...next], footer: UNREVIEWED_FOOTER };
  }

  return { pending: listPendingScientificReviews(sessionId), footer: "" };
}

/** One-shot Stop hold for the main agent. Empty when there is nothing to hold. */
export function scientificReviewStopHold(sessionId: string): string | undefined {
  if (!isScientificReviewerAvailable()) return undefined;
  const pending = listPendingScientificReviews(sessionId);
  if (pending.length === 0) return undefined;
  const names = [...new Set(pending.map((p) => p.agentType))].join(", ");
  return [
    `Unreviewed scientific expert report(s): ${names}.`,
    `Do not present these claims as settled. Call Agent(subagent_type="${SCIENTIFIC_REVIEWER_TYPE}", prompt=...) with the original question and each expert report.`,
    "This hold does not replace physical type-gating.",
  ].join("\n");
}

export function appendReviewFooter(content: string, footer: string): string {
  if (!footer) return content;
  return `${content}\n\n${footer}`;
}
