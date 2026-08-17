import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { splitFrontmatter, normalizeFrontmatter } from "../../src/services/skills/parseFrontmatter.js";
import { evaluateSkillPreconditions } from "../../src/services/skills/preconditions.js";
import { setSkills, getModelVisibleSkills, clearSkills } from "../../src/services/skills/registry.js";
import { skillTool } from "../../src/tools/skillTool.js";
import { toolResultText, type ToolContext } from "../../src/tools/Tool.js";
import { ephemeralSkillPermissions } from "../../src/services/skills/ephemeralPermissions.js";
import type { Skill } from "../../src/types/types.js";

function createSkill(
  name: string,
  overrides: {
    depends_on?: string[];
    preconditions?: Skill["preconditions"];
    allowedTools?: string[];
    disableModelInvocation?: boolean;
    paths?: string[];
  } = {},
): Skill {
  const frontmatter = {
    name,
    description: `Description for ${name}`,
    allowedTools: overrides.allowedTools ?? [],
    disableModelInvocation: overrides.disableModelInvocation ?? false,
    hasForkContext: false,
    depends_on: overrides.depends_on,
    preconditions: overrides.preconditions,
    preconditionStatus: overrides.preconditions ? ("verified" as const) : ("none" as const),
    paths: overrides.paths,
    raw: {},
  };

  return {
    name,
    description: `Description for ${name}`,
    filePath: `/skills/${name}/SKILL.md`,
    baseDir: `/skills/${name}`,
    source: "project",
    body: `Body for skill ${name}`,
    depends_on: overrides.depends_on,
    preconditions: overrides.preconditions,
    preconditionStatus: overrides.preconditions ? "verified" : "none",
    frontmatter,
  };
}

test("Skill Frontmatter Parser - Parses rich preconditions and depends_on", () => {
  const yamlContent = `---
name: deploy-service
description: Deploy service to cloud
depends_on:
  - build-artifact
  - test-suite
allowed-tools:
  - Bash
  - Read
preconditions:
  files:
    - Dockerfile
    - package.json
  env:
    DEPLOY_ENV: production
    CLOUD_API_KEY: true
  os:
    - linux
    - darwin
  tools:
    - Bash
    - Read
  binaries:
    - docker
    - kubectl
---
# Deploy Service Skill Instructions
Run the deployment script here.
`;

  const split = splitFrontmatter(yamlContent);
  assert.equal(split.parseError, undefined);

  const fm = normalizeFrontmatter(split.raw, split.body);
  assert.equal(fm.name, "deploy-service");
  assert.deepEqual(fm.depends_on, ["build-artifact", "test-suite"]);
  assert.deepEqual(fm.allowedTools, ["Bash", "Read"]);

  assert.ok(fm.preconditions);
  assert.deepEqual(fm.preconditions.files, ["Dockerfile", "package.json"]);
  assert.deepEqual(fm.preconditions.env, {
    DEPLOY_ENV: "production",
    CLOUD_API_KEY: true,
  });
  assert.deepEqual(fm.preconditions.os, ["linux", "darwin"]);
  assert.deepEqual(fm.preconditions.tools, ["Bash", "Read"]);
  assert.deepEqual(fm.preconditions.binaries, ["docker", "kubectl"]);
});

test("Precondition Evaluator - Workspace files evaluation & traversal guard", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "easy-agent-skill-test-"));
  try {
    const existingFile = path.join(tmpDir, "config.json");
    fs.writeFileSync(existingFile, "{}");

    const skillPassing = createSkill("file-checker-pass", {
      preconditions: { files: ["config.json"] },
    });
    const resPass = evaluateSkillPreconditions(skillPassing, { cwd: tmpDir });
    assert.equal(resPass.isValid, true);
    assert.deepEqual(resPass.unmetReasons, []);

    const skillFailing = createSkill("file-checker-fail", {
      preconditions: { files: ["nonexistent.yaml"] },
    });
    const resFail = evaluateSkillPreconditions(skillFailing, { cwd: tmpDir });
    assert.equal(resFail.isValid, false);
    assert.ok(resFail.unmetReasons.some((r) => r.includes("nonexistent.yaml")));

    // Path traversal rejection
    const skillTraversal = createSkill("file-checker-traversal", {
      preconditions: { files: ["../../../../../../etc/passwd"] },
    });
    const resTraversal = evaluateSkillPreconditions(skillTraversal, { cwd: tmpDir });
    assert.equal(resTraversal.isValid, false);
    assert.ok(
      resTraversal.unmetReasons.some(
        (r) => r.includes("path traversal") || r.includes("Missing required workspace file"),
      ),
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Precondition Evaluator - Environment variables constraints", () => {
  const skillArray = createSkill("env-array-skill", {
    preconditions: { env: ["REQUIRED_TOKEN", "OPTIONAL_KEY"] },
  });

  const resPass = evaluateSkillPreconditions(skillArray, {
    env: { REQUIRED_TOKEN: "abc-123", OPTIONAL_KEY: "present" },
  });
  assert.equal(resPass.isValid, true);

  const resMissing = evaluateSkillPreconditions(skillArray, {
    env: { REQUIRED_TOKEN: "abc-123" },
  });
  assert.equal(resMissing.isValid, false);
  assert.ok(resMissing.unmetReasons.some((r) => r.includes("OPTIONAL_KEY")));

  const skillRecord = createSkill("env-record-skill", {
    preconditions: {
      env: {
        STAGE: "production",
        ENABLE_FEATURE: true,
      },
    },
  });

  const resRecordPass = evaluateSkillPreconditions(skillRecord, {
    env: { STAGE: "production", ENABLE_FEATURE: "true" },
  });
  assert.equal(resRecordPass.isValid, true);

  const resRecordMismatch = evaluateSkillPreconditions(skillRecord, {
    env: { STAGE: "development", ENABLE_FEATURE: "true" },
  });
  assert.equal(resRecordMismatch.isValid, false);
  assert.ok(resRecordMismatch.unmetReasons.some((r) => r.includes("STAGE")));
});

test("Precondition Evaluator - OS platform constraints", () => {
  const skillPosix = createSkill("posix-skill", {
    preconditions: { os: ["darwin", "linux"] },
  });

  const resDarwin = evaluateSkillPreconditions(skillPosix, { platform: "darwin" });
  assert.equal(resDarwin.isValid, true);

  const resLinux = evaluateSkillPreconditions(skillPosix, { platform: "linux" });
  assert.equal(resLinux.isValid, true);

  const resWindows = evaluateSkillPreconditions(skillPosix, { platform: "win32" });
  assert.equal(resWindows.isValid, false);
  assert.ok(resWindows.unmetReasons.some((r) => r.includes("Unsupported operating system")));
});

test("Precondition Evaluator - Required tools and binaries", () => {
  const skillTools = createSkill("tools-skill", {
    preconditions: { tools: ["Bash", "Read", "mcp__db__query"] },
  });

  const resToolsPass = evaluateSkillPreconditions(skillTools, {
    availableTools: new Set(["Bash", "Read", "mcp__db__query", "Write"]),
  });
  assert.equal(resToolsPass.isValid, true);

  const resToolsFail = evaluateSkillPreconditions(skillTools, {
    availableTools: new Set(["Bash", "Read"]),
  });
  assert.equal(resToolsFail.isValid, false);
  assert.ok(resToolsFail.unmetReasons.some((r) => r.includes("mcp__db__query")));

  const skillBinaries = createSkill("binaries-skill", {
    preconditions: { binaries: ["git", "docker"] },
  });

  const resBinPass = evaluateSkillPreconditions(skillBinaries, {
    availableBinaries: new Set(["git", "docker"]),
  });
  assert.equal(resBinPass.isValid, true);

  const resBinFail = evaluateSkillPreconditions(skillBinaries, {
    availableBinaries: new Set(["git"]),
  });
  assert.equal(resBinFail.isValid, false);
  assert.ok(resBinFail.unmetReasons.some((r) => r.includes("docker")));
});

test("Precondition Evaluator - DAG depends_on prerequisites", () => {
  const skillDependent = createSkill("deploy-app", {
    depends_on: ["compile-code", "run-tests"],
  });

  const resDepsSatisfied = evaluateSkillPreconditions(skillDependent, {
    availableSkills: new Set(["compile-code", "run-tests", "deploy-app"]),
  });
  assert.equal(resDepsSatisfied.isValid, true);

  const resDepsMissing = evaluateSkillPreconditions(skillDependent, {
    availableSkills: new Set(["compile-code"]),
  });
  assert.equal(resDepsMissing.isValid, false);
  assert.ok(resDepsMissing.unmetReasons.some((r) => r.includes("run-tests")));
});

test("Discovery-time filtering - getModelVisibleSkills omits skills with unmet preconditions", () => {
  clearSkills();

  const skillAlwaysValid = createSkill("valid-skill", {});
  const skillUnmetEnv = createSkill("unmet-env-skill", {
    preconditions: { env: ["IMPOSSIBLE_ENV_VAR_XYZ_999"] },
  });
  const skillUnmetPlatform = createSkill("unmet-platform-skill", {
    preconditions: { os: ["nonexistent_os"] },
  });

  setSkills([skillAlwaysValid, skillUnmetEnv, skillUnmetPlatform]);

  const visible = getModelVisibleSkills();
  const visibleNames = visible.map((s) => s.name);

  assert.ok(visibleNames.includes("valid-skill"));
  assert.ok(!visibleNames.includes("unmet-env-skill"));
  assert.ok(!visibleNames.includes("unmet-platform-skill"));

  clearSkills();
});

test("Execution-time gating - SkillTool.call enforces preconditions", async () => {
  clearSkills();

  const skillGated = createSkill("execution-gated-skill", {
    preconditions: { env: ["SECRET_AGENT_TOKEN_12345"] },
  });
  setSkills([skillGated]);

  const context: ToolContext = {
    cwd: process.cwd(),
    sessionId: "test-session-123",
  };

  const result = await skillTool.call({ skill: "execution-gated-skill" }, context);
  assert.equal(result.isError, true);
  const text = toolResultText(result.content);
  assert.ok(text.includes("Preconditions failed for skill"));
  assert.ok(text.includes("SECRET_AGENT_TOKEN_12345"));

  clearSkills();
});

test("Execution-time gating - SkillTool.call enforces depends_on and tool preconditions (DEF-02)", async () => {
  clearSkills();

  const skillWithDep = createSkill("dependent-skill", {
    depends_on: ["non-existent-prereq-skill"],
  });
  const skillWithMissingTool = createSkill("tool-gated-skill", {
    preconditions: { tools: ["NonExistentToolXYZ999"] },
  });
  setSkills([skillWithDep, skillWithMissingTool]);

  const context: ToolContext = {
    cwd: process.cwd(),
    sessionId: "test-session-456",
  };

  // 1. Check missing depends_on
  const resDep = await skillTool.call({ skill: "dependent-skill" }, context);
  assert.equal(resDep.isError, true);
  const textDep = toolResultText(resDep.content);
  assert.ok(textDep.includes("Unmet prerequisite skill: \"non-existent-prereq-skill\""));

  // 2. Check missing tool
  const resTool = await skillTool.call({ skill: "tool-gated-skill" }, context);
  assert.equal(resTool.isError, true);
  const textTool = toolResultText(resTool.content);
  assert.ok(textTool.includes("Required tool \"NonExistentToolXYZ999\" is not available"));

  clearSkills();
});

test("Ephemeral permission scoping - Skill allowedTools does NOT permanently mutate session rules", async () => {
  clearSkills();
  ephemeralSkillPermissions.clear();

  const skillWithTools = createSkill("ephemeral-scoped-skill", {
    allowedTools: ["Write", "Bash"],
  });
  setSkills([skillWithTools]);

  let sessionRulesMutated = false;
  let turnRulesCalledWith: string[] = [];

  const context: ToolContext & { addTurnScopedAllowRules?: (rules: string[]) => void } = {
    cwd: process.cwd(),
    sessionId: "test-session-ephemeral",
    addSessionAllowRules: (_rules: string[]) => {
      sessionRulesMutated = true;
    },
    addTurnScopedAllowRules: (rules: string[]) => {
      turnRulesCalledWith = rules;
    },
  };

  const result = await skillTool.call({ skill: "ephemeral-scoped-skill" }, context);
  assert.equal(result.isError, undefined);

  // Verification 1: addSessionAllowRules was NOT called (no session mutation leak)
  assert.equal(sessionRulesMutated, false);

  // Verification 2: addTurnScopedAllowRules received the allowedTools
  assert.deepEqual(turnRulesCalledWith, ["Write", "Bash"]);

  // Verification 3: Ephemeral scope tracks active permissions
  assert.ok(ephemeralSkillPermissions.isToolAllowed("Write"));
  assert.ok(ephemeralSkillPermissions.isToolAllowed("Bash"));
  assert.equal(ephemeralSkillPermissions.isToolAllowed("MemoryWrite"), false);

  // Verification 4: Permissions evaporate when cleared at end of turn
  ephemeralSkillPermissions.clear();
  assert.equal(ephemeralSkillPermissions.isToolAllowed("Write"), false);
  assert.equal(ephemeralSkillPermissions.isToolAllowed("Bash"), false);

  clearSkills();
});
