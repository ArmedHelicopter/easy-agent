#!/usr/bin/env tsx
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import {
  MacosSeatbeltDriver,
  LinuxBwrapDriver,
  LinuxContainerDriver,
  WindowsTokenDriver,
  buildSandboxProfile,
  resolveSandboxSettings,
  annotateStderrWithSandboxFailures,
  hasSandboxViolationTag,
  removeSandboxViolationTags,
} from "../../src/sandbox/index.js";
import {
  RBAC_POLICIES,
  validateRbacAction,
  validateRbacCommand,
} from "../../src/permissions/rbac.js";

describe("Integration: Cross-Platform Sandboxing & RBAC Governance Pipeline", () => {
  let tempWorkspace: string;

  before(async () => {
    tempWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-sandbox-integ-"));
    await fs.mkdir(path.join(tempWorkspace, "src"), { recursive: true });
    await fs.mkdir(path.join(tempWorkspace, ".easy-agent"), { recursive: true });
    await fs.writeFile(path.join(tempWorkspace, "package.json"), JSON.stringify({ name: "test-app" }));
    await fs.writeFile(path.join(tempWorkspace, "src", "index.ts"), "console.log('test');");
  });

  after(async () => {
    try {
      await fs.rm(tempWorkspace, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  describe("Polymorphic Cross-Platform Driver Matrix", () => {
    it("generates restrictive SBPL profile on macOS Seatbelt driver", () => {
      const driver = new MacosSeatbeltDriver();
      const settings = resolveSandboxSettings(
        {
          enabled: true,
          filesystem: {
            allowWrite: [tempWorkspace],
            denyWrite: ["/etc", "/private/etc"],
          },
          network: {
            allowedDomains: ["api.anthropic.com"],
          },
        },
        {},
      );

      const profile = buildSandboxProfile({
        cwd: tempWorkspace,
        settings,
        permissions: { allow: [], deny: [] },
      });

      const sbpl = driver.compileProfile(profile);
      assert(sbpl.includes("(version 1)"), "macOS Seatbelt header present");
      assert(sbpl.includes("(deny default)"), "Deny default present");
      assert(sbpl.includes(tempWorkspace.replace(/\\/g, "\\\\")), "Allows write to temp workspace");
      assert(sbpl.includes("/dev/null"), "Includes standard device write paths");

      const wrapped = driver.wrapCommand("npm run test", profile);
      assert(wrapped.wrappedCommand.startsWith("/usr/bin/sandbox-exec -p '"));
      assert(wrapped.wrappedCommand.includes("npm run test"));
    });

    it("generates Linux Bubblewrap arguments with unshare-net when network is restricted", () => {
      const driver = new LinuxBwrapDriver();
      const settings = resolveSandboxSettings(
        {
          enabled: true,
          filesystem: {
            allowWrite: [tempWorkspace],
            denyWrite: ["/etc/shadow"],
          },
          network: {
            allowedDomains: [],
          },
        },
        {},
      );

      const profile = buildSandboxProfile({
        cwd: tempWorkspace,
        settings,
        permissions: { allow: [], deny: [] },
      });

      const args = driver.buildBwrapArgs(profile);
      assert(args.includes("--unshare-net"), "Linux bwrap unshares network namespace when network is restricted");
      assert(args.includes("--ro-bind"), "Linux bwrap binds root read-only");
      assert(args.includes("--bind"), "Linux bwrap binds writable directories");
      assert(args.includes(tempWorkspace), "Linux bwrap includes temp workspace");

      const wrapped = driver.wrapCommand("git status", profile);
      assert(wrapped.wrappedCommand.startsWith("bwrap --ro-bind / /"));
      assert(wrapped.wrappedCommand.includes("git status"));
    });

    it("generates Linux Container fallback arguments with volume isolation", () => {
      const driver = new LinuxContainerDriver();
      const settings = resolveSandboxSettings(
        {
          enabled: true,
          filesystem: {
            allowWrite: [tempWorkspace],
            denyWrite: ["/etc"],
          },
          network: {
            allowedDomains: ["registry.npmjs.org"],
          },
        },
        {},
      );

      const profile = buildSandboxProfile({
        cwd: tempWorkspace,
        settings,
        permissions: { allow: [], deny: [] },
      });

      const args = driver.buildContainerArgs(profile);
      assert(args.includes("run"), "Includes container run command");
      assert(args.includes("--net=bridge"), "Includes bridge network when domains allowed");
      assert(args.includes("-v"), "Includes volume flag");
      assert(args.includes(`${tempWorkspace}:${tempWorkspace}:rw`), "Mounts workspace rw");

      const wrapped = driver.wrapCommand("node -v", profile);
      assert(wrapped.wrappedCommand.includes("/bin/sh -c 'node -v'"));
    });

    it("generates Windows Token & ACL policy with path assertion wrapper", () => {
      const driver = new WindowsTokenDriver();
      const settings = resolveSandboxSettings(
        {
          enabled: true,
          filesystem: {
            allowWrite: [tempWorkspace],
            denyWrite: ["C:\\Windows"],
          },
          network: {
            allowedDomains: ["api.anthropic.com"],
          },
        },
        {},
      );

      const profile = buildSandboxProfile({
        cwd: tempWorkspace,
        settings,
        permissions: { allow: [], deny: [] },
      });

      const policy = driver.compileProfile(profile);
      assert(policy.includes("[AllowWritePaths]"), "Windows policy includes AllowWritePaths");
      assert(policy.includes("[DenyWritePaths]"), "Windows policy includes DenyWritePaths");
      assert(policy.includes(tempWorkspace), "Windows policy includes temp workspace");

      const wrapped = driver.wrapCommand("dir", profile);
      assert(wrapped.wrappedCommand.includes("powershell.exe -NoProfile -NonInteractive"));
      assert(wrapped.wrappedCommand.includes("dir"));
    });
  });

  describe("Filesystem Write Boundary Enforcement across RBAC Tiers", () => {
    it("Auditor tier rejects all write operations and non-read-only shell executions", () => {
      const auditor = RBAC_POLICIES.auditor;

      // 1. Filesystem write rejection
      const writeRes = validateRbacAction(
        auditor,
        "Write",
        { file_path: path.join(tempWorkspace, "src", "index.ts") },
        tempWorkspace,
      );
      assert.strictEqual(writeRes.allowed, false, "Auditor cannot write to workspace");

      // 2. Read inspection allowed
      const readRes = validateRbacAction(
        auditor,
        "Read",
        { file_path: path.join(tempWorkspace, "src", "index.ts") },
        tempWorkspace,
      );
      assert.strictEqual(readRes.allowed, true, "Auditor can read files");

      // 3. Bash tool action rejected under auditor role
      const bashAction = validateRbacAction(auditor, "Bash", { command: "rm -rf /" }, tempWorkspace);
      assert.strictEqual(bashAction.allowed, false, "Auditor cannot execute mutating Bash");

      // 4. Command validator permits read-only command and blocks mutating command
      const catCmd = validateRbacCommand(auditor, "cat package.json");
      assert.strictEqual(catCmd.allowed, true, "Command validator allows read-only cat");

      const buildCmd = validateRbacCommand(auditor, "npm run build");
      assert.strictEqual(buildCmd.allowed, false, "Command validator blocks mutating build");
    });

    it("Developer tier permits workspace writes and enforces system path boundaries", () => {
      const dev = RBAC_POLICIES.developer;

      // 1. Workspace write allowed
      const writeAllowed = validateRbacAction(
        dev,
        "Write",
        { file_path: path.join(tempWorkspace, "src", "helper.ts") },
        tempWorkspace,
      );
      assert.strictEqual(writeAllowed.allowed, true, "Developer can write inside workspace");

      // 2. System path write denied
      const systemWrite = validateRbacAction(
        dev,
        "Write",
        { file_path: "/etc/passwd" },
        tempWorkspace,
      );
      assert.strictEqual(systemWrite.allowed, false, "Developer cannot write to /etc/passwd");

      // 3. Path traversal outside workspace denied
      const traversalWrite = validateRbacAction(
        dev,
        "Write",
        { file_path: "../sibling-project/hack.js" },
        tempWorkspace,
      );
      assert.strictEqual(traversalWrite.allowed, false, "Developer cannot write via traversal");

      // 4. Allowed dev commands pass
      const testCmd = validateRbacAction(dev, "Bash", { command: "npm test" }, tempWorkspace);
      assert.strictEqual(testCmd.allowed, true, "Developer can run npm test");

      // 5. Destructive commands blocked
      const rmRootCmd = validateRbacAction(dev, "Bash", { command: "rm -rf /" }, tempWorkspace);
      assert.strictEqual(rmRootCmd.allowed, false, "Developer cannot execute destructive commands");
    });

    it("Operator tier permits elevated administrative tools and system operations", () => {
      const operator = RBAC_POLICIES.operator;

      const teamDel = validateRbacAction(operator, "TeamDelete", {}, tempWorkspace);
      assert.strictEqual(teamDel.allowed, true, "Operator can execute TeamDelete");

      const sysCmd = validateRbacAction(operator, "Bash", { command: "systemctl status nginx" }, tempWorkspace);
      assert.strictEqual(sysCmd.allowed, true, "Operator can execute systemctl");
    });
  });

  describe("Sandbox Violation Annotation & Diagnostics Feedback", () => {
    it("attributes sandbox error indicators to sandbox violation tag", () => {
      const stderr = "fatal: /workspace/project: Operation not permitted";
      const annotated = annotateStderrWithSandboxFailures(stderr, 1);

      assert(hasSandboxViolationTag(annotated), "Annotated stderr has sandbox_violations tag");
      assert(annotated.includes("<sandbox_violations>"), "Contains start tag");
      assert(annotated.includes("</sandbox_violations>"), "Contains end tag");

      const cleaned = removeSandboxViolationTags(annotated);
      assert(!hasSandboxViolationTag(cleaned), "Cleaned output does not have tag");
      assert.strictEqual(cleaned, stderr);
    });

    it("does not tag successful zero exit codes or unrelated errors", () => {
      const cleanStderr = "warning: unused variable foo";
      const res0 = annotateStderrWithSandboxFailures(cleanStderr, 0);
      assert.strictEqual(res0, cleanStderr, "Exit code 0 is not annotated");

      const normalErr = annotateStderrWithSandboxFailures("Error: Cannot find module 'bar'", 1);
      assert(!hasSandboxViolationTag(normalErr), "Unrelated error is not tagged as sandbox violation");
    });
  });
});
