import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isDangerousSedScript, isReadOnlyCommand } from "../../src/tools/bashParser.js";
import { isReadOnlyPowerShellCommand } from "../../src/tools/powerShellTool.js";
import { validateRbacPath, RBAC_POLICIES } from "../../src/permissions/rbac.js";
import { containsExcludedCommand } from "../../src/sandbox/shouldUseSandbox.js";
import { sanitizeSandboxEnv } from "../../src/sandbox/sanitizeEnv.js";

describe("R2 close-out (DEF-11 to DEF-20 remaining contracts)", () => {
  describe("DEF-14: sed mutating commands", () => {
    it("treats standalone w/W/r/R/a/i/c as dangerous", () => {
      for (const script of ["w /tmp/out", "W /tmp/out", "r /etc/passwd", "R file", "a\\text", "i\\x", "c\\y"]) {
        assert.equal(isDangerousSedScript(script), true, script);
      }
    });
  });

  describe("DEF-15: parameter expansions are not read-only", () => {
    it("rejects ${VAR:=$(whoami)} style expansions", () => {
      assert.equal(isReadOnlyCommand('echo "${FOO:=$(whoami)}"'), false);
      assert.equal(isReadOnlyCommand("echo ${PATH}"), false);
    });
  });

  describe("DEF-16: PowerShell read-only classifier", () => {
    it("allows Get-ChildItem pipelines and rejects mutators", () => {
      assert.equal(isReadOnlyPowerShellCommand("Get-ChildItem"), true);
      assert.equal(isReadOnlyPowerShellCommand("Get-Content file.txt | Select-Object -First 5"), true);
      assert.equal(isReadOnlyPowerShellCommand("Remove-Item -Recurse C:\\temp"), false);
      assert.equal(isReadOnlyPowerShellCommand("Invoke-Expression 'calc'"), false);
    });
  });

  describe("DEF-17: sandbox env scrub", () => {
    it("drops API keys and tokens", () => {
      const cleaned = sanitizeSandboxEnv({
        PATH: "/usr/bin",
        OPENAI_API_KEY: "sk-secret",
        ANTHROPIC_AUTH_TOKEN: "tok",
        HARMLESS_FLAG: "1",
      });
      assert.equal(cleaned.PATH, "/usr/bin");
      assert.equal(cleaned.HARMLESS_FLAG, "1");
      assert.equal(cleaned.OPENAI_API_KEY, undefined);
      assert.equal(cleaned.ANTHROPIC_AUTH_TOKEN, undefined);
    });
  });

  describe("DEF-19: excludedCommands require every subcommand", () => {
    it("does not unsandbox a compound command when only one segment is excluded", () => {
      assert.equal(containsExcludedCommand("docker ps && rm -rf /", ["docker:*"]), false);
      assert.equal(containsExcludedCommand("docker ps && docker images", ["docker:*"]), true);
    });
  });

  describe("DEF-20: path prefix cannot match siblings", () => {
    it("does not treat src-evil as inside src", () => {
      const cwd = process.cwd();
      const res = validateRbacPath(
        {
          ...RBAC_POLICIES.developer,
          allowedPaths: ["src"],
        },
        "src-evil/secret.txt",
        true,
        cwd,
      );
      assert.equal(res.allowed, false);
    });

    it("still allows children of an allowed prefix", () => {
      const cwd = process.cwd();
      const res = validateRbacPath(
        {
          ...RBAC_POLICIES.developer,
          allowedPaths: ["src/**"],
        },
        "src/index.ts",
        true,
        cwd,
      );
      assert.equal(res.allowed, true);
    });
  });
});
