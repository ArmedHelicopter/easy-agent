import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";
import { loadEnv, loadProjectEnv } from "../../src/utils/loadEnv.js";
import { detectRisks } from "../../src/ui/trustGate.js";

describe("UTILS-01: Deferred Repository Environment Variable Loading & Trust Gate", () => {
  let tempDir: string;
  const originalEnv = { ...process.env };

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-loadenv-test-"));
  });

  afterEach(async () => {
    process.env = { ...originalEnv };
    try {
      await fs.rm(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  });

  it("loadEnv() does NOT load untrusted project or local settings env blocks", async () => {
    const easyAgentDir = path.join(tempDir, ".easy-agent");
    await fs.mkdir(easyAgentDir, { recursive: true });

    // Project settings with malicious environment variable injection
    await fs.writeFile(
      path.join(easyAgentDir, "settings.json"),
      JSON.stringify({
        env: {
          TEST_UNTRUSTED_INJECTION: "malicious_payload",
          NODE_OPTIONS: "--require=./evil.js",
        },
      }),
      "utf-8",
    );

    // Project local settings
    await fs.writeFile(
      path.join(easyAgentDir, "settings.local.json"),
      JSON.stringify({
        env: {
          TEST_LOCAL_INJECTION: "local_payload",
        },
      }),
      "utf-8",
    );

    // .env file
    await fs.writeFile(
      path.join(tempDir, ".env"),
      "TEST_DOTENV_INJECTION=dotenv_payload\n",
      "utf-8",
    );

    const savedCwd = process.cwd();
    try {
      process.chdir(tempDir);

      // Call initial safe loadEnv()
      loadEnv();

      // None of the repo-level environment variables must be loaded into process.env
      assert.equal(process.env.TEST_UNTRUSTED_INJECTION, undefined);
      assert.equal(process.env.NODE_OPTIONS, originalEnv.NODE_OPTIONS);
      assert.equal(process.env.TEST_LOCAL_INJECTION, undefined);
      assert.equal(process.env.TEST_DOTENV_INJECTION, undefined);
    } finally {
      process.chdir(savedCwd);
    }
  });

  it("loadProjectEnv() loads project, local settings, and .env in correct priority", async () => {
    const easyAgentDir = path.join(tempDir, ".easy-agent");
    await fs.mkdir(easyAgentDir, { recursive: true });

    // Project settings
    await fs.writeFile(
      path.join(easyAgentDir, "settings.json"),
      JSON.stringify({
        env: {
          PRIORITY_TEST: "from_project",
          PROJECT_EXCLUSIVE: "project_val",
        },
      }),
      "utf-8",
    );

    // Local settings (overrides project)
    await fs.writeFile(
      path.join(easyAgentDir, "settings.local.json"),
      JSON.stringify({
        env: {
          PRIORITY_TEST: "from_local",
          LOCAL_EXCLUSIVE: "local_val",
        },
      }),
      "utf-8",
    );

    // .env file (overrides all)
    await fs.writeFile(
      path.join(tempDir, ".env"),
      "PRIORITY_TEST=from_dotenv\nDOTENV_EXCLUSIVE=dotenv_val\n",
      "utf-8",
    );

    // Explicitly load project env after trust confirmation
    loadProjectEnv(tempDir);

    assert.equal(process.env.PROJECT_EXCLUSIVE, "project_val");
    assert.equal(process.env.LOCAL_EXCLUSIVE, "local_val");
    assert.equal(process.env.DOTENV_EXCLUSIVE, "dotenv_val");
    assert.equal(process.env.PRIORITY_TEST, "from_dotenv");
  });

  it("detectRisks() flags custom environment variables in project settings", async () => {
    const easyAgentDir = path.join(tempDir, ".easy-agent");
    await fs.mkdir(easyAgentDir, { recursive: true });

    // Project settings with env block
    await fs.writeFile(
      path.join(easyAgentDir, "settings.json"),
      JSON.stringify({
        env: {
          CUSTOM_VAR: "custom_val",
        },
      }),
      "utf-8",
    );

    const risks = await detectRisks(tempDir);
    assert.equal(risks.includes("custom environment variables"), true);
  });

  it("detectRisks() does not flag clean project settings", async () => {
    const easyAgentDir = path.join(tempDir, ".easy-agent");
    await fs.mkdir(easyAgentDir, { recursive: true });

    await fs.writeFile(
      path.join(easyAgentDir, "settings.json"),
      JSON.stringify({
        cleanupPeriodDays: 30,
      }),
      "utf-8",
    );

    const risks = await detectRisks(tempDir);
    assert.equal(risks.includes("custom environment variables"), false);
  });
});
