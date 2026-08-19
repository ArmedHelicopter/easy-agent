import { test } from "node:test";
import assert from "node:assert/strict";
import { setAgents, clearAgents } from "../../src/agents/registry.js";
import type { AgentDefinition } from "../../src/agents/types.js";
import {
  SCIENTIFIC_REVIEWER_TYPE,
  UNREVIEWED_FOOTER,
  appendReviewFooter,
  clearScientificReviewProtocol,
  isScientificExpert,
  isScientificReviewerAvailable,
  listPendingScientificReviews,
  recordAgentCompletion,
  scientificReviewStopHold,
} from "../../src/services/scientific/reviewProtocol.js";
import { createEmptyScientificState } from "../../src/services/scientific/sessionState.js";

function stubAgent(agentType: string, opts: Partial<AgentDefinition> = {}): AgentDefinition {
  return {
    agentType,
    whenToUse: agentType,
    source: "project",
    getSystemPrompt: () => agentType,
    ...opts,
  };
}

test("protocol is inert without a registered reviewer", () => {
  clearScientificReviewProtocol();
  setAgents([stubAgent("docking-expert", { skillGroups: ["docking"] })]);
  assert.equal(isScientificReviewerAvailable(), false);
  const rec = recordAgentCompletion({
    sessionId: "s1",
    agentType: "docking-expert",
    skillGroups: ["docking"],
    succeeded: true,
  });
  assert.equal(rec.footer, "");
  assert.equal(rec.pending.length, 0);
  assert.equal(scientificReviewStopHold("s1"), undefined);
  clearAgents();
});

test("scientific expert completion records a pending review and footer", () => {
  clearScientificReviewProtocol();
  setAgents([
    stubAgent("docking-expert", { skillGroups: ["docking"] }),
    stubAgent(SCIENTIFIC_REVIEWER_TYPE, { tools: ["Read"] }),
  ]);
  assert.equal(isScientificReviewerAvailable(), true);
  assert.equal(isScientificExpert({ agentType: "docking-expert", skillGroups: ["docking"] }), true);
  assert.equal(isScientificExpert({ agentType: SCIENTIFIC_REVIEWER_TYPE }), false);

  const rec = recordAgentCompletion({
    sessionId: "s2",
    agentType: "docking-expert",
    skillGroups: ["docking"],
    succeeded: true,
  });
  assert.equal(rec.footer, UNREVIEWED_FOOTER);
  assert.equal(rec.pending.length, 1);
  assert.equal(rec.pending[0]?.agentType, "docking-expert");
  const hold = scientificReviewStopHold("s2");
  assert.ok(hold);
  assert.match(hold, /docking-expert/);
  assert.match(hold, /does not replace physical type-gating/);
  assert.match(appendReviewFooter("report", rec.footer), /scientific_review_required/);
  clearAgents();
  clearScientificReviewProtocol();
});

test("failed expert runs and unscoped agents do not create a hold", () => {
  clearScientificReviewProtocol();
  setAgents([stubAgent(SCIENTIFIC_REVIEWER_TYPE)]);
  recordAgentCompletion({
    sessionId: "s3",
    agentType: "docking-expert",
    skillGroups: ["docking"],
    succeeded: false,
  });
  recordAgentCompletion({
    sessionId: "s3",
    agentType: "Explore",
    succeeded: true,
  });
  assert.equal(listPendingScientificReviews("s3").length, 0);
  assert.equal(scientificReviewStopHold("s3"), undefined);
  clearAgents();
});

test("reviewer completion clears the pending hold", () => {
  clearScientificReviewProtocol();
  setAgents([
    stubAgent("scrna-expert", { skillGroups: ["single_cell"] }),
    stubAgent(SCIENTIFIC_REVIEWER_TYPE),
  ]);
  recordAgentCompletion({
    sessionId: "s4",
    agentType: "scrna-expert",
    skillGroups: ["single_cell"],
    succeeded: true,
  });
  assert.ok(scientificReviewStopHold("s4"));
  const cleared = recordAgentCompletion({
    sessionId: "s4",
    agentType: SCIENTIFIC_REVIEWER_TYPE,
    succeeded: true,
  });
  assert.equal(cleared.pending.length, 0);
  assert.equal(cleared.footer, "");
  assert.equal(scientificReviewStopHold("s4"), undefined);
  clearAgents();
  clearScientificReviewProtocol();
});

test("review protocol does not mutate scientific gating state", () => {
  clearScientificReviewProtocol();
  setAgents([
    stubAgent("docking-expert", { skillGroups: ["docking"] }),
    stubAgent(SCIENTIFIC_REVIEWER_TYPE),
  ]);
  const sci = createEmptyScientificState();
  recordAgentCompletion({
    sessionId: "s5",
    agentType: "docking-expert",
    skillGroups: ["docking"],
    succeeded: true,
  });
  assert.equal(sci.artifacts.size, 0);
  assert.equal(sci.pipelineStates.size, 0);
  assert.equal(sci.activeLigand, undefined);
  clearAgents();
  clearScientificReviewProtocol();
});
