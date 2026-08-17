import { test } from "node:test";
import assert from "node:assert/strict";
import * as os from "node:os";
import * as path from "node:path";
import * as fs from "node:fs/promises";

import { toolResultText, type ToolContext } from "../../src/tools/Tool.js";
import { fileReadTool } from "../../src/tools/fileReadTool.js";
import { fileWriteTool } from "../../src/tools/fileWriteTool.js";
import { fileEditTool } from "../../src/tools/fileEditTool.js";
import { multiEditTool } from "../../src/tools/multiEditTool.js";
import { globTool } from "../../src/tools/globTool.js";
import { grepTool } from "../../src/tools/grepTool.js";
import { bashTool } from "../../src/tools/bashTool.js";
import { powerShellTool } from "../../src/tools/powerShellTool.js";
import { webFetchTool } from "../../src/tools/webFetchTool.js";
import { webSearchTool } from "../../src/tools/webSearchTool.js";
import { listMcpResourcesTool } from "../../src/tools/listMcpResourcesTool.js";
import { readMcpResourceTool } from "../../src/tools/readMcpResourceTool.js";
import { memoryWriteTool } from "../../src/tools/memoryWriteTool.js";
import { todoWriteTool } from "../../src/tools/todoWriteTool.js";
import { taskCreateTool } from "../../src/tools/taskCreateTool.js";
import { taskUpdateTool } from "../../src/tools/taskUpdateTool.js";
import { taskGetTool } from "../../src/tools/taskGetTool.js";
import { taskListTool } from "../../src/tools/taskListTool.js";
import { enterPlanModeTool } from "../../src/tools/enterPlanModeTool.js";
import { exitPlanModeTool } from "../../src/tools/exitPlanModeTool.js";
import { skillTool, createScopedSkillTool } from "../../src/tools/skillTool.js";
import { createSkillSearchTool } from "../../src/tools/skillSearchTool.js";
import { askUserQuestionTool } from "../../src/tools/askUserQuestionTool.js";
import { agentTool } from "../../src/tools/agentTool.js";
import { teamCreateTool } from "../../src/tools/teamCreateTool.js";
import { teamDeleteTool } from "../../src/tools/teamDeleteTool.js";
import { sendMessageTool } from "../../src/tools/sendMessageTool.js";
import { parseToolInput } from "../../src/tools/validation.js";
import { z } from "zod";

function makeDummyContext(cwd: string): ToolContext {
  return {
    cwd,
    sessionId: "test-session",
    abortSignal: new AbortController().signal,
  };
}

test("parseToolInput: formats errors in human-friendly bullet points", () => {
  const schema = z.object({
    name: z.string().min(1, "name is required"),
    count: z.number(),
  });

  const res = parseToolInput(schema, {});
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.result.isError, true);
    assert.match(toolResultText(res.result.content), /Error: Tool parameter validation failed:/);
    assert.match(toolResultText(res.result.content), /- name:/);
    assert.match(toolResultText(res.result.content), /- count:/);
  }
});

test("TOOLS-03: File system tools reject empty or malformed inputs with Zod validation", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-val-fs-"));
  const ctx = makeDummyContext(tmpDir);

  try {
    // FileRead
    const readResEmpty = await fileReadTool.call({}, ctx);
    assert.equal(readResEmpty.isError, true);
    assert.match(toolResultText(readResEmpty.content), /Tool parameter validation failed/);
    assert.match(toolResultText(readResEmpty.content), /file_path/);

    const readResBadType = await fileReadTool.call({ file_path: 123 }, ctx);
    assert.equal(readResBadType.isError, true);
    assert.match(toolResultText(readResBadType.content), /Tool parameter validation failed/);

    // FileWrite
    const writeResEmpty = await fileWriteTool.call({}, ctx);
    assert.equal(writeResEmpty.isError, true);
    assert.match(toolResultText(writeResEmpty.content), /file_path/);
    assert.match(toolResultText(writeResEmpty.content), /content/);

    // FileEdit
    const editResEmpty = await fileEditTool.call({}, ctx);
    assert.equal(editResEmpty.isError, true);
    assert.match(toolResultText(editResEmpty.content), /file_path/);
    assert.match(toolResultText(editResEmpty.content), /old_string/);
    assert.match(toolResultText(editResEmpty.content), /new_string/);

    // MultiEdit
    const multiEditResEmpty = await multiEditTool.call({}, ctx);
    assert.equal(multiEditResEmpty.isError, true);
    assert.match(toolResultText(multiEditResEmpty.content), /file_path/);
    assert.match(toolResultText(multiEditResEmpty.content), /edits/);

    const multiEditResBadEdits = await multiEditTool.call(
      { file_path: "foo.txt", edits: [] },
      ctx,
    );
    assert.equal(multiEditResBadEdits.isError, true);
    assert.match(toolResultText(multiEditResBadEdits.content), /edits/);

    // Glob
    const globResEmpty = await globTool.call({}, ctx);
    assert.equal(globResEmpty.isError, true);
    assert.match(toolResultText(globResEmpty.content), /pattern/);

    // Grep
    const grepResEmpty = await grepTool.call({}, ctx);
    assert.equal(grepResEmpty.isError, true);
    assert.match(toolResultText(grepResEmpty.content), /pattern/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("TOOLS-03: Execution and Web tools reject empty or malformed inputs", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-val-exec-"));
  const ctx = makeDummyContext(tmpDir);

  try {
    // Bash
    const bashResEmpty = await bashTool.call({}, ctx);
    assert.equal(bashResEmpty.isError, true);
    assert.match(toolResultText(bashResEmpty.content), /command/);

    // PowerShell
    const psResEmpty = await powerShellTool.call({}, ctx);
    assert.equal(psResEmpty.isError, true);
    assert.match(toolResultText(psResEmpty.content), /command/);

    // WebFetch
    const fetchResEmpty = await webFetchTool.call({}, ctx);
    assert.equal(fetchResEmpty.isError, true);
    assert.match(toolResultText(fetchResEmpty.content), /url/);

    // WebSearch
    const searchResEmpty = await webSearchTool.call({}, ctx);
    assert.equal(searchResEmpty.isError, true);
    assert.match(toolResultText(searchResEmpty.content), /query/);

    const searchResShort = await webSearchTool.call({ query: "a" }, ctx);
    assert.equal(searchResShort.isError, true);
    assert.match(toolResultText(searchResShort.content), /query must be at least 2 characters/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("TOOLS-03: MCP tools validate inputs correctly", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-val-mcp-"));
  const ctx = makeDummyContext(tmpDir);

  try {
    // ListMcpResources has optional fields, so {} is valid input schema
    const listRes = await listMcpResourcesTool.call({}, ctx);
    assert.equal(listRes.isError, undefined);

    // ReadMcpResource requires server and uri
    const readMcpResEmpty = await readMcpResourceTool.call({}, ctx);
    assert.equal(readMcpResEmpty.isError, true);
    assert.match(toolResultText(readMcpResEmpty.content), /server/);
    assert.match(toolResultText(readMcpResEmpty.content), /uri/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("TOOLS-03: Memory and Tasks tools reject empty or malformed inputs", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-val-task-"));
  const ctx = makeDummyContext(tmpDir);

  try {
    // MemoryWrite
    const memResEmpty = await memoryWriteTool.call({}, ctx);
    assert.equal(memResEmpty.isError, true);
    assert.match(toolResultText(memResEmpty.content), /name/);
    assert.match(toolResultText(memResEmpty.content), /description/);
    assert.match(toolResultText(memResEmpty.content), /type/);
    assert.match(toolResultText(memResEmpty.content), /content/);

    const memResBadType = await memoryWriteTool.call(
      { name: "foo", description: "bar", type: "invalid_type", content: "baz" },
      ctx,
    );
    assert.equal(memResBadType.isError, true);
    assert.match(toolResultText(memResBadType.content), /type/);

    // TodoWrite
    const todoResEmpty = await todoWriteTool.call({}, ctx);
    assert.equal(todoResEmpty.isError, true);
    assert.match(toolResultText(todoResEmpty.content), /todos/);

    const todoResBadItem = await todoWriteTool.call(
      { todos: [{ content: "do it", status: "pending" }] },
      ctx,
    );
    assert.equal(todoResBadItem.isError, true);
    assert.match(toolResultText(todoResBadItem.content), /activeForm/);

    // TaskCreate
    const taskCreateEmpty = await taskCreateTool.call({}, ctx);
    assert.equal(taskCreateEmpty.isError, true);
    assert.match(toolResultText(taskCreateEmpty.content), /subject/);
    assert.match(toolResultText(taskCreateEmpty.content), /description/);

    // TaskUpdate
    const taskUpdateEmpty = await taskUpdateTool.call({}, ctx);
    assert.equal(taskUpdateEmpty.isError, true);
    assert.match(toolResultText(taskUpdateEmpty.content), /taskId/);

    // TaskGet
    const taskGetEmpty = await taskGetTool.call({}, ctx);
    assert.equal(taskGetEmpty.isError, true);
    assert.match(toolResultText(taskGetEmpty.content), /taskId/);

    // TaskList has no required arguments
    const taskListRes = await taskListTool.call({}, ctx);
    assert.equal(taskListRes.isError, undefined);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("TOOLS-03: Plan Mode tools validate inputs correctly", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-val-plan-"));
  const ctx = makeDummyContext(tmpDir);

  try {
    // EnterPlanMode
    const enterPlanEmpty = await enterPlanModeTool.call({}, ctx);
    assert.equal(enterPlanEmpty.isError, true);
    assert.match(toolResultText(enterPlanEmpty.content), /reason/);

    // ExitPlanMode
    const exitPlanEmpty = await exitPlanModeTool.call({}, ctx);
    assert.equal(exitPlanEmpty.isError, true);
    assert.match(toolResultText(exitPlanEmpty.content), /summary/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("TOOLS-03: Skills and Interaction tools reject empty or malformed inputs", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-val-skill-"));
  const ctx = makeDummyContext(tmpDir);

  try {
    // Skill
    const skillEmpty = await skillTool.call({}, ctx);
    assert.equal(skillEmpty.isError, true);
    assert.match(toolResultText(skillEmpty.content), /skill/);

    const scopedSkill = createScopedSkillTool(["test-group"]);
    const scopedSkillEmpty = await scopedSkill.call({}, ctx);
    assert.equal(scopedSkillEmpty.isError, true);
    assert.match(toolResultText(scopedSkillEmpty.content), /skill/);

    // SkillSearch
    const skillSearchTool = createSkillSearchTool();
    const searchEmpty = await skillSearchTool.call({}, ctx);
    assert.equal(searchEmpty.isError, true);
    assert.match(toolResultText(searchEmpty.content), /query/);

    // AskUserQuestion
    const askEmpty = await askUserQuestionTool.call({}, ctx);
    assert.equal(askEmpty.isError, true);
    assert.match(toolResultText(askEmpty.content), /questions/);

    const askBadOptions = await askUserQuestionTool.call(
      {
        questions: [
          {
            question: "Choose a database?",
            header: "DB",
            options: [{ label: "Only one option" }],
          },
        ],
      },
      ctx,
    );
    assert.equal(askBadOptions.isError, true);
    assert.match(toolResultText(askBadOptions.content), /options/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("TOOLS-03: Agent and Teams tools reject empty or malformed inputs", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-val-agent-"));
  const ctx = makeDummyContext(tmpDir);

  try {
    // Agent
    const agentEmpty = await agentTool.call({}, ctx);
    assert.equal(agentEmpty.isError, true);
    assert.match(toolResultText(agentEmpty.content), /prompt/);
    assert.match(toolResultText(agentEmpty.content), /description/);

    // TeamCreate
    const teamCreateEmpty = await teamCreateTool.call({}, ctx);
    assert.equal(teamCreateEmpty.isError, true);
    assert.match(toolResultText(teamCreateEmpty.content), /team_name/);

    // TeamDelete has no required params
    const teamDeleteEmpty = await teamDeleteTool.call({}, ctx);
    // Since no team is active, it returns "Error: no team is currently active", but not schema validation failure
    assert.equal(teamDeleteEmpty.isError, true);
    assert.match(toolResultText(teamDeleteEmpty.content), /no team is currently active/);

    // SendMessage
    const sendMsgEmpty = await sendMessageTool.call({}, ctx);
    assert.equal(sendMsgEmpty.isError, true);
    assert.match(toolResultText(sendMsgEmpty.content), /to/);
    assert.match(toolResultText(sendMsgEmpty.content), /message/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
