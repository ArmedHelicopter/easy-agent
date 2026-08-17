import { test } from "node:test";
import assert from "node:assert/strict";
import * as os from "node:os";
import * as path from "node:path";
import * as fs from "node:fs/promises";
import type { MessageParam } from "@anthropic-ai/sdk/resources/messages.js";
import { normalizeMessagesForAPI } from "../../src/services/api/streaming.js";
import {
  writeToMailbox,
  drainUnreadMessages,
} from "../../src/utils/teammateMailbox.js";
import { isolateHome, rmRetry } from "../helpers/testUtils.js";
import {
  registerAsyncAgent,
  completeAsyncAgent,
  failAsyncAgent,
  getAsyncAgent,
  clearAllAsyncAgents,
  getRunningAsyncAgents,
  subscribeAsyncAgents,
  killAsyncAgent,
} from "../../src/state/asyncAgentStore.js";
import { setActiveTeam, clearActiveTeam } from "../../src/state/teamContext.js";
import { TEAM_LEAD_NAME } from "../../src/utils/teamHelpers.js";

test("AGENTS-01: normalizeMessagesForAPI merges adjacent user messages cleanly", () => {
  // Case 1: Multiple string user messages
  const stringMessages: MessageParam[] = [
    { role: "user", content: "First instruction" },
    { role: "user", content: "Second instruction" },
    { role: "assistant", content: "Acknowledged" },
  ];

  const normalized1 = normalizeMessagesForAPI(stringMessages, "claude-3-7-sonnet-20250219", false);
  assert.equal(normalized1.length, 2);
  assert.equal(normalized1[0].role, "user");
  assert.equal(normalized1[0].content, "First instruction\n\nSecond instruction");
  assert.equal(normalized1[1].role, "assistant");

  // Case 2: Tool result block + mailbox attachment string
  const toolAndMailboxMessages: MessageParam[] = [
    { role: "user", content: "Initial query" },
    {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "call_123",
          name: "FileRead",
          input: { path: "src/main.ts" },
        },
      ],
    },
    {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "call_123",
          content: "console.log('hello');",
        },
      ],
    },
    {
      role: "user",
      content: "<teammate-messages>\nMessage from lead\n</teammate-messages>",
    },
  ];

  const normalized2 = normalizeMessagesForAPI(toolAndMailboxMessages, "claude-3-7-sonnet-20250219", false);
  assert.equal(normalized2.length, 3);
  assert.equal(normalized2[0].role, "user");
  assert.equal(normalized2[1].role, "assistant");
  assert.equal(normalized2[2].role, "user");

  // Verify the merged user message content contains both the tool_result and the text block
  const userBlocks = normalized2[2].content;
  assert.ok(Array.isArray(userBlocks));
  assert.equal(userBlocks.length, 2);
  assert.equal((userBlocks[0] as any).type, "tool_result");
  assert.equal((userBlocks[0] as any).tool_use_id, "call_123");
  assert.equal((userBlocks[1] as any).type, "text");
  assert.match((userBlocks[1] as any).text, /<teammate-messages>/);
});

test("AGENTS-01: normalizeMessagesForAPI consecutive same-role merging across multiple turns", () => {
  // Test scenario 1: 3 consecutive user messages
  const multiUserMessages: MessageParam[] = [
    { role: "user", content: "Step 1" },
    { role: "user", content: "Step 2" },
    { role: "user", content: "Step 3" },
  ];
  const normalizedUser = normalizeMessagesForAPI(multiUserMessages, "claude-3-7-sonnet-20250219", false);
  assert.equal(normalizedUser.length, 1);
  assert.equal(normalizedUser[0].role, "user");
  assert.equal(normalizedUser[0].content, "Step 1\n\nStep 2\n\nStep 3");

  // Test scenario 2: 2 consecutive assistant messages
  const multiAssistantMessages: MessageParam[] = [
    { role: "user", content: "Initial query" },
    { role: "assistant", content: "Working on it..." },
    { role: "assistant", content: "Done!" },
  ];
  const normalizedAssistant = normalizeMessagesForAPI(multiAssistantMessages, "claude-3-7-sonnet-20250219", false);
  assert.equal(normalizedAssistant.length, 2);
  assert.equal(normalizedAssistant[0].role, "user");
  assert.equal(normalizedAssistant[1].role, "assistant");
  assert.equal(normalizedAssistant[1].content, "Working on it...\n\nDone!");
});

test("AGENTS-01: Team Lead mailbox draining via active team", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-lead-"));
  const restoreHome = isolateHome(tmpDir);
  const teamName = `lead-test-team-${Date.now()}`;

  try {
    setActiveTeam({
      teamName,
      leadAgentId: `${TEAM_LEAD_NAME}@${teamName}`,
      teamFilePath: path.join(tmpDir, ".easy-agent", "teams", teamName, "team.json"),
      createdAt: Date.now(),
    });

    // Subagent sends message to team lead
    await writeToMailbox(
      TEAM_LEAD_NAME,
      {
        from: "coder",
        text: "Implementation finished, ready for review",
        timestamp: new Date().toISOString(),
      },
      teamName,
    );

    // Lead drains mailbox
    const unread = await drainUnreadMessages(TEAM_LEAD_NAME, teamName);
    assert.equal(unread.length, 1);
    assert.equal(unread[0].from, "coder");
    assert.equal(unread[0].text, "Implementation finished, ready for review");

    // Second drain is empty
    const unread2 = await drainUnreadMessages(TEAM_LEAD_NAME, teamName);
    assert.equal(unread2.length, 0);
  } finally {
    clearActiveTeam();
    restoreHome();
    await rmRetry(tmpDir);
  }
});

test("AGENTS-02: Async agent registration, lifecycle subscription, and tracking", async () => {
  clearAllAsyncAgents();

  try {
    assert.equal(getRunningAsyncAgents().length, 0);

    registerAsyncAgent({
      agentId: "agent-101",
      agentType: "general-purpose",
      prompt: "Perform background security audit",
      outputFile: "/tmp/agent-101.output",
    });

    registerAsyncAgent({
      agentId: "agent-102",
      agentType: "general-purpose",
      prompt: "Perform background lint analysis",
      outputFile: "/tmp/agent-102.output",
    });

    const running = getRunningAsyncAgents();
    assert.equal(running.length, 2);
    assert.equal(running[0].agentId, "agent-101");
    assert.equal(running[1].agentId, "agent-102");

    let notificationCount = 0;
    const unsubscribe = subscribeAsyncAgents((_agentId, _snapshot) => {
      notificationCount++;
    });

    // Complete agent 1
    completeAsyncAgent("agent-101", {
      agentType: "general-purpose",
      finalText: "Audit passed with 0 findings",
      messages: [],
      totalTokens: 1500,
      inputTokens: 1000,
      outputTokens: 500,
      totalToolUseCount: 3,
      turnCount: 2,
      totalDurationMs: 1200,
      reason: "completed",
    });

    assert.equal(getRunningAsyncAgents().length, 1);
    assert.equal(getRunningAsyncAgents()[0].agentId, "agent-102");

    // Kill agent 2
    killAsyncAgent("agent-102");
    assert.equal(getRunningAsyncAgents().length, 0);

    assert.ok(notificationCount >= 2);
    unsubscribe();
  } finally {
    clearAllAsyncAgents();
  }
});

test("DEF-28: completeAsyncAgent and failAsyncAgent do not overwrite killed sub-agent status", () => {
  clearAllAsyncAgents();

  try {
    const agent = registerAsyncAgent({
      agentId: "agent-kill-guard",
      agentType: "general-purpose",
      prompt: "Audit codebase",
      outputFile: "/tmp/agent-kill.output",
    });

    assert.equal(agent.status, "running");

    // Abort the agent
    const killed = killAsyncAgent("agent-kill-guard");
    assert.equal(killed, true);
    assert.equal(getAsyncAgent("agent-kill-guard")?.status, "killed");

    // Attempt to call completeAsyncAgent (simulating loop winding down)
    completeAsyncAgent("agent-kill-guard", {
      agentType: "general-purpose",
      finalText: "Should not overwrite",
      messages: [],
      totalTokens: 100,
      inputTokens: 50,
      outputTokens: 50,
      totalToolUseCount: 1,
      turnCount: 1,
      totalDurationMs: 500,
      reason: "completed",
    });

    // Verify status is STILL "killed"
    assert.equal(getAsyncAgent("agent-kill-guard")?.status, "killed");

    // Attempt to call failAsyncAgent
    failAsyncAgent("agent-kill-guard", "Should not overwrite error", 600);

    // Verify status is STILL "killed"
    assert.equal(getAsyncAgent("agent-kill-guard")?.status, "killed");
  } finally {
    clearAllAsyncAgents();
  }
});
