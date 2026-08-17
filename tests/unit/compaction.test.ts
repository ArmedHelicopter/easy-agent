import { test } from "node:test";
import assert from "node:assert/strict";
import type { MessageParam } from "@anthropic-ai/sdk/resources/messages.js";
import {
  microCompactMessages,
  OLD_TOOL_RESULT_PLACEHOLDER,
} from "../../src/context/compaction.js";
import {
  renderStructuredSystemPrompt,
  SYSTEM_PROMPT_STATIC_START,
  SYSTEM_PROMPT_STATIC_END,
  SYSTEM_PROMPT_DYNAMIC_START,
  SYSTEM_PROMPT_DYNAMIC_END,
} from "../../src/context/systemPrompt.js";
import { formatAnthropicSystem, formatAnthropicTools } from "../../src/services/api/streaming.js";
import type Anthropic from "@anthropic-ai/sdk";

test("microCompactMessages: does nothing when message count is less than 10", () => {
  const messages: MessageParam[] = [
    { role: "user", content: "hello" },
    {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "call_read_1",
          name: "Read",
          input: { file_path: "foo.txt" },
        },
      ],
    },
    {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "call_read_1",
          content: "file contents",
        },
      ],
    },
  ];

  const result = microCompactMessages(messages);
  assert.equal(result.messages.length, messages.length);
  assert.equal(result.compactedToolIds.length, 0);
  assert.deepEqual(result.messages, messages);
});

test("microCompactMessages: compacts stale compactable tool results beyond recent 8 messages", () => {
  const messages: MessageParam[] = [
    // Turn 1 (idx 0, 1, 2) - Old
    { role: "user", content: "read file" },
    {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "call_read_1",
          name: "Read",
          input: { file_path: "a.ts" },
        },
      ],
    },
    {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "call_read_1",
          content: "huge file content that should be compacted",
        },
      ],
    },
    // Turn 2 (idx 3, 4, 5) - Old
    { role: "user", content: "run bash" },
    {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "call_bash_1",
          name: "Bash",
          input: { command: "ls" },
        },
        {
          type: "tool_use",
          id: "call_custom_1",
          name: "AskUserQuestion",
          input: { questions: [] },
        },
      ],
    },
    {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "call_bash_1",
          content: "bash output line 1\nbash output line 2",
        },
        {
          type: "tool_result",
          tool_use_id: "call_custom_1",
          content: "User selected option B",
        },
      ],
    },
    // Turn 3 (idx 6, 7) - Old
    { role: "user", content: "grep something" },
    {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "call_grep_1",
          name: "Grep",
          input: { pattern: "foo" },
        },
      ],
    },
    // 8 recent messages: index 8 to 15
    {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "call_grep_1",
          content: "grep results in recent window",
        },
      ],
    },
    { role: "assistant", content: "found results" },
    { role: "user", content: "continue" },
    { role: "assistant", content: "ok" },
    { role: "user", content: "do more" },
    { role: "assistant", content: "working" },
    { role: "user", content: "check status" },
    { role: "assistant", content: "all done" },
  ];

  assert.equal(messages.length, 16);

  const result = microCompactMessages(messages);

  // Message 2 (tool_result for call_read_1) should be compacted
  const msg2 = result.messages[2];
  assert.ok(Array.isArray(msg2.content));
  const toolResult2 = msg2.content[0];
  assert.equal(toolResult2.type, "tool_result");
  if (toolResult2.type === "tool_result") {
    assert.equal(toolResult2.content, OLD_TOOL_RESULT_PLACEHOLDER);
  }

  // Message 5: call_bash_1 should be compacted, but call_custom_1 (AskUserQuestion) must NOT be compacted
  const msg5 = result.messages[5];
  assert.ok(Array.isArray(msg5.content));
  const bashResult = msg5.content[0];
  const customResult = msg5.content[1];
  assert.equal(bashResult.type, "tool_result");
  if (bashResult.type === "tool_result") {
    assert.equal(bashResult.content, OLD_TOOL_RESULT_PLACEHOLDER);
  }
  assert.equal(customResult.type, "tool_result");
  if (customResult.type === "tool_result") {
    assert.equal(customResult.content, "User selected option B");
  }

  // Message 8 (recent window) should NOT be compacted
  const msg8 = result.messages[8];
  assert.ok(Array.isArray(msg8.content));
  const recentGrepResult = msg8.content[0];
  assert.equal(recentGrepResult.type, "tool_result");
  if (recentGrepResult.type === "tool_result") {
    assert.equal(recentGrepResult.content, "grep results in recent window");
  }

  assert.deepEqual(result.compactedToolIds, ["call_read_1", "call_bash_1"]);
});

test("microCompactMessages: supports all compactable tool names", () => {
  const tools = [
    "Read",
    "Grep",
    "Glob",
    "Bash",
    "PowerShell",
    "Edit",
    "MultiEdit",
    "Write",
    "WebFetch",
  ];

  const messages: MessageParam[] = [];

  for (let i = 0; i < tools.length; i++) {
    const toolName = tools[i];
    const toolId = `call_${toolName}_${i}`;
    messages.push(
      { role: "user", content: `Run ${toolName}` },
      {
        role: "assistant",
        content: [{ type: "tool_use", id: toolId, name: toolName, input: {} }],
      },
      {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: toolId, content: `output of ${toolName}` }],
      },
    );
  }

  // Add dummy padding turns so recent 8 messages don't include earlier tool calls
  for (let i = 0; i < 8; i++) {
    messages.push({ role: i % 2 === 0 ? "user" : "assistant", content: `pad ${i}` });
  }

  const result = microCompactMessages(messages);
  // All tools in the older window should have been compacted
  for (let i = 0; i < tools.length; i++) {
    const toolId = `call_${tools[i]}_${i}`;
    assert.ok(result.compactedToolIds.includes(toolId), `Tool ${tools[i]} should be compacted`);
  }
});

test("microCompactMessages: idempotency test", () => {
  const messages: MessageParam[] = [
    { role: "user", content: "read" },
    {
      role: "assistant",
      content: [{ type: "tool_use", id: "t1", name: "Read", input: {} }],
    },
    {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "t1", content: "content" }],
    },
    { role: "assistant", content: "done" },
    { role: "user", content: "1" },
    { role: "assistant", content: "2" },
    { role: "user", content: "3" },
    { role: "assistant", content: "4" },
    { role: "user", content: "5" },
    { role: "assistant", content: "6" },
    { role: "user", content: "7" },
    { role: "assistant", content: "8" },
  ];

  const firstPass = microCompactMessages(messages);
  const secondPass = microCompactMessages(firstPass.messages);

  assert.deepEqual(firstPass.messages, secondPass.messages);
  assert.equal(secondPass.compactedToolIds.length, 0);
});

test("CORE-02: renderStructuredSystemPrompt splits static and dynamic blocks with ephemeral cache_control", () => {
  const parts = [
    SYSTEM_PROMPT_STATIC_START,
    "You are Easy Agent, a terminal-native assistant.",
    "Coding instructions: be concise.",
    SYSTEM_PROMPT_STATIC_END,
    SYSTEM_PROMPT_DYNAMIC_START,
    "Environment: cwd=/test",
    "Memory index: none",
    SYSTEM_PROMPT_DYNAMIC_END,
  ];

  const structured = renderStructuredSystemPrompt(parts);
  assert.equal(structured.length, 2);

  assert.equal(structured[0].type, "text");
  assert.ok(structured[0].text.includes("You are Easy Agent"));
  assert.deepEqual(structured[0].cache_control, { type: "ephemeral" });

  assert.equal(structured[1].type, "text");
  assert.ok(structured[1].text.includes("Environment: cwd=/test"));
  assert.equal(structured[1].cache_control, undefined);
});

test("CORE-02: formatAnthropicSystem and formatAnthropicTools inject cache_control", () => {
  const systemString = `${SYSTEM_PROMPT_STATIC_START}\nStatic guidance\n${SYSTEM_PROMPT_STATIC_END}\n${SYSTEM_PROMPT_DYNAMIC_START}\nDynamic info\n${SYSTEM_PROMPT_DYNAMIC_END}`;
  const formattedSys = formatAnthropicSystem(systemString);

  assert.ok(Array.isArray(formattedSys));
  if (Array.isArray(formattedSys)) {
    assert.equal(formattedSys.length, 2);
    const block0 = formattedSys[0] as { type: string; text: string; cache_control?: { type: string } };
    assert.equal(block0.text, "Static guidance");
    assert.deepEqual(block0.cache_control, { type: "ephemeral" });
  }

  const sampleTools: Anthropic.Tool[] = [
    { name: "Read", description: "Read tool", input_schema: { type: "object" } },
    { name: "Write", description: "Write tool", input_schema: { type: "object" } },
    { name: "Bash", description: "Bash tool", input_schema: { type: "object" } },
  ];

  const formattedTools = formatAnthropicTools(sampleTools);
  assert.ok(formattedTools);
  assert.equal(formattedTools?.length, 3);
  assert.equal((formattedTools?.[0] as unknown as { cache_control?: unknown }).cache_control, undefined);
  assert.equal((formattedTools?.[1] as unknown as { cache_control?: unknown }).cache_control, undefined);
  assert.deepEqual(
    (formattedTools?.[2] as unknown as { cache_control?: unknown }).cache_control,
    { type: "ephemeral" },
  );
});
