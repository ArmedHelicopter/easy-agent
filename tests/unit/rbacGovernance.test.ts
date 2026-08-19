import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import {
  RBAC_POLICIES,
  RBACEngine,
  getRolePolicy,
  isCommandAllowedByRole,
  isPathAllowedByRole,
  resolveRolePolicy,
  validateRbacAction,
  validateRbacCommand,
  validateRbacPath,
  validateRbacTool,
  extractAllSubcommands,
} from "../../src/permissions/rbac.js";
import type { RolePolicy } from "../../src/permissions/types.js";

describe("Unit: Granular RBAC Role Governance", () => {
  const cwd = process.cwd();

  describe("Tier 1: Auditor Role (Read-Only Compliance)", () => {
    const auditor = RBAC_POLICIES.auditor;

    it("has strict auditor metadata and cannot elevate", () => {
      assert.strictEqual(auditor.role, "auditor");
      assert.strictEqual(auditor.canElevate, false);
    });

    it("permits inspection and read-only tools", () => {
      const allowedTools = [
        "Read",
        "FileRead",
        "Grep",
        "Glob",
        "WebSearch",
        "ListMcpResources",
        "ReadMcpResource",
        "TodoWrite",
        "TaskGet",
        "TaskList",
      ];
      for (const tool of allowedTools) {
        assert.strictEqual(
          validateRbacTool(auditor, tool).allowed,
          true,
          `Auditor should allow tool '${tool}'`,
        );
      }
    });

    it("denies mutating and administrative tools", () => {
      const deniedTools = [
        "Write",
        "Edit",
        "MultiEdit",
        "FileWrite",
        "FileEdit",
        "TeamCreate",
        "TeamDelete",
        "Agent",
      ];
      for (const tool of deniedTools) {
        const result = validateRbacTool(auditor, tool);
        assert.strictEqual(result.allowed, false, `Auditor must deny tool '${tool}'`);
        assert.strictEqual(result.hardDeny, true, "Auditor violations must be hard-denied");
      }
    });

    it("strictly forbids file write actions", () => {
      const writeAction = validateRbacAction(
        auditor,
        "Write",
        { file_path: "src/index.ts", content: "evil" },
        cwd,
      );
      assert.strictEqual(writeAction.allowed, false);
      assert(writeAction.reason?.includes("auditor"));

      const editAction = validateRbacAction(
        auditor,
        "Edit",
        { file_path: "package.json", target: "a", replacement: "b" },
        cwd,
      );
      assert.strictEqual(editAction.allowed, false);
    });

    it("permits read-only shell commands and blocks mutating shell commands", () => {
      const safeCommands = [
        "git status",
        "git log -n 5",
        "cat README.md",
        "ls -la",
        "grep -r pattern src/",
        "head -n 20 package.json",
      ];
      for (const cmd of safeCommands) {
        assert.strictEqual(
          validateRbacCommand(auditor, cmd).allowed,
          true,
          `Auditor should allow read-only command '${cmd}'`,
        );
      }

      const mutatingCommands = [
        "rm -rf /",
        "npm install lodash",
        "touch newfile.txt",
        "echo test > file.txt",
        "git commit -m 'feat'",
        "cargo build",
      ];
      for (const cmd of mutatingCommands) {
        const res = validateRbacCommand(auditor, cmd);
        assert.strictEqual(res.allowed, false, `Auditor must block mutating command '${cmd}'`);
        assert.strictEqual(res.hardDeny, true);
      }
    });
  });

  describe("Tier 2: Developer Role (Software Engineering)", () => {
    const dev = RBAC_POLICIES.developer;

    it("permits standard development and execution tools", () => {
      const allowedTools = [
        "Read",
        "Write",
        "Edit",
        "MultiEdit",
        "FileRead",
        "FileWrite",
        "FileEdit",
        "Grep",
        "Glob",
        "Bash",
        "PowerShell",
        "Skill",
        "SkillSearch",
        "TaskCreate",
        "TaskGet",
        "TaskList",
        "TaskUpdate",
        "SendMessage",
        "WebSearch",
        "WebFetch",
        "Agent",
      ];
      for (const tool of allowedTools) {
        assert.strictEqual(validateRbacTool(dev, tool).allowed, true, `Dev should allow '${tool}'`);
      }
    });

    it("denies dangerous administrative tools like TeamDelete", () => {
      const res = validateRbacTool(dev, "TeamDelete");
      assert.strictEqual(res.allowed, false);
      assert(res.reason?.includes("denied"));
    });

    it("allows file writes within project workspace", () => {
      const workspacePaths = [
        "src/app.ts",
        "tests/unit/math.test.ts",
        "package.json",
        "./README.md",
        path.join(cwd, "src", "index.ts"),
      ];
      for (const p of workspacePaths) {
        const res = validateRbacAction(dev, "Write", { file_path: p }, cwd);
        assert.strictEqual(res.allowed, true, `Dev should be able to write to '${p}'`);
      }
    });

    it("blocks writes outside workspace and to critical system/secret files", () => {
      const forbiddenPaths = [
        "/etc/passwd",
        "/usr/bin/node",
        "C:\\Windows\\System32\\drivers.sys",
        "~/.ssh/id_rsa",
        "~/.aws/credentials",
        "../outside-workspace.txt",
        ".easy-agent/settings.json",
        ".easy-agent/skills/secret-skill.md",
        "AGENT.md",
      ];
      for (const p of forbiddenPaths) {
        const res = validateRbacAction(dev, "Write", { file_path: p }, cwd);
        assert.strictEqual(res.allowed, false, `Dev must NOT be allowed to write to '${p}'`);
      }
    });

    it("allows standard dev commands and blocks high-risk destructive commands", () => {
      const devCommands = [
        "git status",
        "git diff HEAD~1",
        "npm test",
        "node dist/cli.js",
        "npx tsc --noEmit",
        "cargo check",
        "pytest tests/",
        "python3 -m unittest",
        "ls -la",
        "mkdir -p temp",
        "touch test.txt",
      ];
      for (const cmd of devCommands) {
        assert.strictEqual(
          validateRbacCommand(dev, cmd).allowed,
          true,
          `Dev should allow command '${cmd}'`,
        );
      }

      const destructiveCommands = [
        "rm -rf /",
        "rm -rf /*",
        "mkfs /dev/sda1",
        "dd if=/dev/zero of=/dev/sda",
        ":(){ :|:& };:",
      ];
      for (const cmd of destructiveCommands) {
        assert.strictEqual(
          validateRbacCommand(dev, cmd).allowed,
          false,
          `Dev must block destructive command '${cmd}'`,
        );
      }
    });

    it("rejects commands not matching allowed prefixes when command list is enforced", () => {
      const nonDevCommand = "custom_unknown_binary --flag";
      const res = validateRbacCommand(dev, nonDevCommand);
      assert.strictEqual(res.allowed, false);
      assert(res.reason?.includes("cannot execute command starting with"));
    });

    it("allows vina by basename so a cached binary path can run", () => {
      assert.strictEqual(validateRbacCommand(dev, "vina --help").allowed, true);
      assert.strictEqual(validateRbacCommand(dev, "vina.exe --version").allowed, true);
      assert.strictEqual(
        validateRbacCommand(dev, String.raw`E:\cache\vina\vina.exe --receptor r.pdbqt`).allowed,
        true,
      );
    });
  });

  describe("Tier 3: Operator Role (DevOps & Infrastructure)", () => {
    const operator = RBAC_POLICIES.operator;

    it("permits broad tools including TeamDelete and administrative capabilities", () => {
      assert.strictEqual(validateRbacTool(operator, "TeamDelete").allowed, true);
      assert.strictEqual(validateRbacTool(operator, "TeamCreate").allowed, true);
      assert.strictEqual(validateRbacTool(operator, "Bash").allowed, true);
      assert.strictEqual(validateRbacTool(operator, "PowerShell").allowed, true);
    });

    it("allows operations across arbitrary filesystem paths", () => {
      const paths = ["/etc/systemd/system/app.service", "C:\\Deployment\\app", "/var/log/syslog"];
      for (const p of paths) {
        const res = validateRbacAction(operator, "Write", { file_path: p }, cwd);
        assert.strictEqual(res.allowed, true, `Operator should be allowed to write to '${p}'`);
      }
    });

    it("allows broad shell execution including system service commands", () => {
      const opCommands = [
        "systemctl restart service",
        "docker compose up -d",
        "kubectl apply -f deployment.yaml",
        "helm upgrade --install web ./chart",
      ];
      for (const cmd of opCommands) {
        assert.strictEqual(
          validateRbacCommand(operator, cmd).allowed,
          true,
          `Operator should allow '${cmd}'`,
        );
      }
    });
  });

  describe("Custom Roles & Policy Resolver", () => {
    it("resolves built-in policies and falls back appropriately", () => {
      assert.strictEqual(getRolePolicy("auditor").role, "auditor");
      assert.strictEqual(getRolePolicy("developer").role, "developer");
      assert.strictEqual(getRolePolicy("operator").role, "operator");
      assert.strictEqual(getRolePolicy("unknown_role" as string).role, "unknown_role");
    });

    it("resolves active role policy from permission settings", () => {
      const settingsAuditor = resolveRolePolicy({
        mode: "default",
        allow: [],
        deny: [],
        role: "auditor",
      });
      assert.strictEqual(settingsAuditor.role, "auditor");

      const settingsDefault = resolveRolePolicy({ mode: "default", allow: [], deny: [] });
      assert.strictEqual(settingsDefault.role, "developer");
    });

    it("supports custom roles with declarative tool, path, and command constraints", () => {
      const customRoles: Record<string, Partial<RolePolicy>> = {
        "ci-runner": {
          description: "CI Automated Test Runner",
          allowedTools: ["Read", "Grep", "Glob", "Bash"],
          allowedPaths: ["./**", "dist/**"],
          deniedPaths: [".env*", "secrets/**"],
          allowedCommandPrefixes: ["npm", "node", "git"],
          canElevate: false,
        },
      };

      const ciPolicy = getRolePolicy("ci-runner", customRoles);
      assert.strictEqual(ciPolicy.role, "ci-runner");
      assert.strictEqual(validateRbacTool(ciPolicy, "Read").allowed, true);
      assert.strictEqual(validateRbacTool(ciPolicy, "Write").allowed, false);

      assert.strictEqual(validateRbacPath(ciPolicy, "dist/index.js", true, cwd).allowed, true);
      assert.strictEqual(validateRbacPath(ciPolicy, ".env.production", false, cwd).allowed, false);

      assert.strictEqual(validateRbacCommand(ciPolicy, "npm test").allowed, true);
      assert.strictEqual(validateRbacCommand(ciPolicy, "cargo build").allowed, false);
    });
  });

  describe("RBAC Engine Class", () => {
    it("manages role registry, custom registrations, and action validation", () => {
      const engine = new RBACEngine({
        reviewer: {
          allowedTools: ["Read", "Grep", "Glob"],
          canElevate: false,
        },
      });

      const reviewerPolicy = engine.getPolicy("reviewer");
      assert.strictEqual(reviewerPolicy.role, "reviewer");

      const readCheck = engine.validate("reviewer", "Read", { file_path: "src/main.ts" });
      assert.strictEqual(readCheck.allowed, true);

      const writeCheck = engine.validate("reviewer", "Write", { file_path: "src/main.ts" });
      assert.strictEqual(writeCheck.allowed, false);

      // Register new role dynamically
      engine.registerRole("qa-lead", {
        allowedTools: ["Read", "Bash", "TaskGet"],
        allowedCommandPrefixes: ["npm", "pytest"],
      });

      assert.strictEqual(engine.validate("qa-lead", "Bash", { command: "npm test" }).allowed, true);
      assert.strictEqual(
        engine.validate("qa-lead", "Bash", { command: "systemctl restart" }).allowed,
        false,
      );
    });
  });

  describe("Live checkPermission Integration (DEF-04)", () => {
    it("enforces RBAC role policy inside checkPermission", async () => {
      const { checkPermission } = await import("../../src/permissions/permissions.js");
      const { fileWriteTool } = await import("../../src/tools/fileWriteTool.js");
      const { fileReadTool } = await import("../../src/tools/fileReadTool.js");

      // 1. Auditor running writeTool should be hard-denied by RBAC
      const denyRes = await checkPermission({
        tool: fileWriteTool,
        input: { file_path: "src/index.ts", content: "forbidden" },
        cwd,
        settings: {
          mode: "default",
          role: "auditor",
          allow: [],
          deny: [],
        },
      });
      assert.strictEqual(denyRes.behavior, "deny");
      assert.ok(denyRes.reason.includes("RBAC Policy 'auditor'"));

      // 2. Auditor running readTool should be allowed
      const allowRes = await checkPermission({
        tool: fileReadTool,
        input: { file_path: "src/index.ts" },
        cwd,
        settings: {
          mode: "default",
          role: "auditor",
          allow: [],
          deny: [],
        },
      });
      assert.strictEqual(allowRes.behavior, "allow");
    });
  });

  describe("DEF-21: Compound Shell Command Validation in validateRbacCommand", () => {
    const devPolicy = RBAC_POLICIES.developer;
    const auditorPolicy = RBAC_POLICIES.auditor;

    it("allows compound commands composed entirely of permitted subcommands", () => {
      const allowedCompound = [
        "npm test && npx tsc",
        "git status; git log -n 5",
        "cat package.json | grep version",
        "npm run build || echo build_failed",
      ];
      for (const cmd of allowedCompound) {
        const res = validateRbacCommand(devPolicy, cmd);
        assert.strictEqual(res.allowed, true, `Expected '${cmd}' to be allowed for developer`);
      }
    });

    it("blocks compound commands with forbidden/denied subcommands chained via operators", () => {
      const forbiddenCompound = [
        "git status && rm -rf /",
        "npm test ; sudo shutdown now",
        "cat file.txt | rm -rf .",
        "echo safe && mkfs /dev/sda",
        "git status \n rm -rf /",
        "git log `rm -rf /`",
        "echo $(rm -rf /)",
      ];
      for (const cmd of forbiddenCompound) {
        const res = validateRbacCommand(devPolicy, cmd);
        assert.strictEqual(res.allowed, false, `Expected '${cmd}' to be denied for developer`);
      }
    });

    it("blocks unauthorized command prefixes in any chained subcommand", () => {
      const customRole: RolePolicy = {
        role: "frontend-dev",
        name: "Frontend Dev",
        description: "Only npm and git allowed",
        allowedTools: new Set(["Bash", "Read"]),
        allowedCommandPrefixes: ["npm", "git"],
        allowedPaths: ["*"],
        canElevate: false,
      };

      assert.strictEqual(validateRbacCommand(customRole, "npm test && git status").allowed, true);
      assert.strictEqual(
        validateRbacCommand(customRole, "git status && curl http://evil.com").allowed,
        false,
      );
      assert.strictEqual(
        validateRbacCommand(customRole, "npm run build ; python exploit.py").allowed,
        false,
      );
    });

    it("enforces read-only requirement on all subcommands for auditor role", () => {
      assert.strictEqual(
        validateRbacCommand(auditorPolicy, "git status && cat README.md").allowed,
        true,
      );
      assert.strictEqual(
        validateRbacCommand(auditorPolicy, "git status && npm install").allowed,
        false,
      );
      assert.strictEqual(
        validateRbacCommand(auditorPolicy, "cat foo.txt ; rm foo.txt").allowed,
        false,
      );
    });

    it("extracts nested substitutions, newlines, and background operators as separate subcommands", () => {
      const extracted = extractAllSubcommands(
        "git status && echo $(rm -rf /)\ncat `mkfs /dev/sda`",
      );
      assert.ok(extracted.some((s) => s.includes("git status")));
      assert.ok(extracted.some((s) => s.includes("rm -rf /")));
      assert.ok(extracted.some((s) => s.includes("mkfs /dev/sda")));
    });

    it("does not treat quoted operators as additional shell commands", () => {
      const quoted = extractAllSubcommands('echo "git status && rm -rf /"');
      assert.equal(quoted.length, 1);
      assert.match(quoted[0] ?? "", /^echo /);
      // The quoted payload is an argument, not an executable — developer may run echo
      assert.equal(validateRbacCommand(devPolicy, 'echo "git status && rm -rf /"').allowed, true);
    });

    it("allows empty or whitespace-only commands", () => {
      assert.equal(validateRbacCommand(devPolicy, "").allowed, true);
      assert.equal(validateRbacCommand(devPolicy, "   \n\t  ").allowed, true);
    });
  });
});
