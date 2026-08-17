import { test } from "node:test";
import assert from "node:assert/strict";
import type { MessageParam } from "@anthropic-ai/sdk/resources/messages.js";
import { handleClearCommand } from "../../src/core/queryEngine/commands/misc.js";
import type { CommandContext } from "../../src/core/queryEngine/commands/context.js";
import { tokenCountWithEstimation } from "../../src/utils/tokens.js";
import type { Usage } from "../../src/types/message.js";

test("handleClearCommand: empties messages and invalidates usage anchor", () => {
  let messages: MessageParam[] = [
    { role: "user", content: "hello" },
    { role: "assistant", content: "hi" },
  ];
  let usageAnchorInvalidated = false;

  const mockCtx: Partial<CommandContext> = {
    cwd: "/test",
    getMessages: () => messages,
    setMessages: (newMsgs) => {
      messages = newMsgs;
    },
    invalidateUsageAnchor: () => {
      usageAnchorInvalidated = true;
    },
  };

  const gen = handleClearCommand(mockCtx as CommandContext);
  const events = [];
  let next = gen.next();
  while (!next.done) {
    events.push(next.value);
    next = gen.next();
  }

  assert.equal(next.value.handled, true);
  assert.equal(messages.length, 0);
  assert.equal(usageAnchorInvalidated, true);
  assert.equal(events.length, 3);
  assert.equal(events[0].type, "session_cleared");
  assert.equal(events[1].type, "messages_updated");
  assert.equal(events[2].type, "command");
});

test("tokenCountWithEstimation: bounds check ignores out-of-range usageAnchorIndex", () => {
  const staleUsage: Usage = {
    input_tokens: 50000,
    output_tokens: 2000,
  };

  // Stale anchor from prior 10-turn session
  const staleAnchorIndex = 9;

  // After /clear and a new turn, we have only 1 new message
  const freshMessages: MessageParam[] = [
    { role: "user", content: "hello world" },
  ];

  // If usageAnchorIndex is out of range (stale anchor index >= freshMessages.length),
  // tokenCountWithEstimation must NOT add the 52,000 stale usage tokens!
  const count = tokenCountWithEstimation(freshMessages, {
    usage: staleUsage,
    usageAnchorIndex: staleAnchorIndex,
  });

  // A 2-word message is ~3-10 tokens, definitely not 52,000+
  assert.ok(count < 50, `Expected token count to be small, but got ${count}`);
});

test("tokenCountWithEstimation: valid in-bounds usageAnchorIndex adds usage and suffix", () => {
  const usage: Usage = {
    input_tokens: 1000,
    output_tokens: 100,
  };

  const messages: MessageParam[] = [
    { role: "user", content: "old message 1" },
    { role: "assistant", content: "old response 1" },
    { role: "user", content: "new message 2" },
  ];

  // Anchor is at index 1 (old response 1)
  const count = tokenCountWithEstimation(messages, {
    usage,
    usageAnchorIndex: 1,
  });

  // Base is 1100 tokens + rough token count of "new message 2"
  assert.ok(count >= 1100, `Expected token count >= 1100, got ${count}`);
  assert.ok(count < 1200, `Expected token count < 1200, got ${count}`);
});
