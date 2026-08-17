import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import {
  MacosSeatbeltDriver,
  LinuxBwrapDriver,
  LinuxContainerDriver,
  WindowsTokenDriver,
  NoopSandboxDriver,
  getPlatformSandboxDriver,
  isPlatformSupported,
  getSandboxUnavailableReason,
  _resetAvailabilityCache,
  buildSandboxProfile,
  resolveSandboxSettings,
  wrapWithSandbox,
  type SandboxProfile,
} from "../../src/sandbox/index.js";

describe("Unit: Cross-Platform Sandbox Drivers", () => {
  const sampleProfile: SandboxProfile = {
    filesystem: {
      allowWrite: ["/workspace/project", "/tmp/scratch"],
      denyWrite: ["/workspace/project/.easy-agent/settings.json", "/etc/shadow"],
      allowRead: ["/workspace/project"],
      denyRead: ["~/.ssh"],
    },
    network: {
      allowedDomains: ["api.anthropic.com", "github.com"],
      deniedDomains: ["evil.com"],
    },
  };

  const sampleIsolatedProfile: SandboxProfile = {
    filesystem: {
      allowWrite: ["/workspace/project"],
      denyWrite: ["/etc"],
      allowRead: [],
      denyRead: [],
    },
    network: {
      allowedDomains: [],
      deniedDomains: ["*"],
    },
  };

  describe("Driver Metadata & Availability", () => {
    it("instantiates MacosSeatbeltDriver with correct name and platform", () => {
      const driver = new MacosSeatbeltDriver();
      assert.strictEqual(driver.name, "macos-seatbelt");
      assert.strictEqual(driver.platform, "darwin");
      if (process.platform === "darwin") {
        assert.strictEqual(typeof driver.isAvailable(), "boolean");
      } else {
        assert.strictEqual(driver.isAvailable(), false);
        assert(driver.getUnavailableReason()?.includes("darwin"));
      }
    });

    it("instantiates LinuxBwrapDriver with correct name and platform", () => {
      const driver = new LinuxBwrapDriver();
      assert.strictEqual(driver.name, "linux-bwrap");
      assert.strictEqual(driver.platform, "linux");
      if (process.platform !== "linux") {
        assert.strictEqual(driver.isAvailable(), false);
        assert(driver.getUnavailableReason()?.includes("Linux"));
      }
    });

    it("instantiates LinuxContainerDriver with correct name and platform", () => {
      const driver = new LinuxContainerDriver();
      assert.strictEqual(driver.name, "linux-container");
      assert.strictEqual(driver.platform, "linux");
      if (process.platform !== "linux") {
        assert.strictEqual(driver.isAvailable(), false);
        assert(driver.getUnavailableReason()?.includes("Linux"));
      }
    });

    it("instantiates WindowsTokenDriver with correct name and platform", () => {
      const driver = new WindowsTokenDriver();
      assert.strictEqual(driver.name, "windows-token");
      assert.strictEqual(driver.platform, "win32");
      if (process.platform === "win32") {
        assert.strictEqual(driver.isAvailable(), true);
        assert.strictEqual(driver.getUnavailableReason(), undefined);
      } else {
        assert.strictEqual(driver.isAvailable(), false);
        assert(driver.getUnavailableReason()?.includes("win32"));
      }
    });

    it("instantiates NoopSandboxDriver as fallback", () => {
      const driver = new NoopSandboxDriver();
      assert.strictEqual(driver.name, "noop");
      assert.strictEqual(driver.isAvailable(), false);
      assert(driver.getUnavailableReason()?.includes("not supported"));
      const wrapped = driver.wrapCommand("echo hello", sampleProfile);
      assert.strictEqual(wrapped.wrappedCommand, "echo hello");
      assert.strictEqual(wrapped.profile, "");
    });
  });

  describe("Dynamic Platform Driver Resolution", () => {
    it("resolves correct driver for explicit platform arguments", () => {
      const macDriver = getPlatformSandboxDriver("darwin");
      assert(macDriver instanceof MacosSeatbeltDriver);

      const linuxDriver = getPlatformSandboxDriver("linux");
      assert(linuxDriver instanceof LinuxBwrapDriver || linuxDriver instanceof LinuxContainerDriver);

      const winDriver = getPlatformSandboxDriver("win32");
      assert(winDriver instanceof WindowsTokenDriver);

      const noopDriver = getPlatformSandboxDriver("freebsd" as NodeJS.Platform);
      assert(noopDriver instanceof NoopSandboxDriver);
    });

    it("correctly identifies supported platforms", () => {
      assert.strictEqual(isPlatformSupported("darwin"), true);
      assert.strictEqual(isPlatformSupported("linux"), true);
      assert.strictEqual(isPlatformSupported("win32"), true);
      assert.strictEqual(isPlatformSupported("aix" as NodeJS.Platform), false);
      assert.strictEqual(isPlatformSupported("android" as NodeJS.Platform), false);
    });

    it("evaluates getSandboxUnavailableReason when disabled vs enabled", () => {
      _resetAvailabilityCache();
      assert.strictEqual(getSandboxUnavailableReason(false), undefined);
    });
  });

  describe("macOS Seatbelt Profile Compilation & Command Wrapping", () => {
    it("compiles SBPL policy with file and network rules", () => {
      const driver = new MacosSeatbeltDriver();
      const sbpl = driver.compileProfile(sampleProfile);

      assert(sbpl.includes("(version 1)"), "Includes SBPL version declaration");
      assert(sbpl.includes("(deny default)"), "Denies default operations");
      assert(sbpl.includes('(subpath "/workspace/project")'), "Allows write to workspace");
      assert(sbpl.includes('(subpath "/workspace/project/.easy-agent/settings.json")'), "Denies critical path");
      assert(sbpl.includes("(allow file-read*"), "Allows scoped file reads");
      assert(sbpl.includes("(deny file-read*"), "Denies sensitive file reads");
      assert(!/\(allow file-read\*\)\s*$/m.test(sbpl), "Must not emit unrestricted file-read*");
      assert(sbpl.includes("(allow network*)"), "Allows outbound network when domains present");
      assert(sbpl.includes('(literal "/dev/null")'), "Allows standard device node writes");
    });

    it("compiles isolated network SBPL policy when no domains are allowed", () => {
      const driver = new MacosSeatbeltDriver();
      const sbpl = driver.compileProfile(sampleIsolatedProfile);
      assert(sbpl.includes("(deny network-outbound)"), "Denies outbound network traffic");
    });

    it("wraps command in sandbox-exec invocation", () => {
      const driver = new MacosSeatbeltDriver();
      const res = driver.wrapCommand("git status --short", sampleProfile);
      assert(res.wrappedCommand.startsWith("/usr/bin/sandbox-exec -p '"));
      assert(res.wrappedCommand.includes("/bin/bash -lc 'git status --short'"));
      assert(res.profile.length > 0);
    });

    it("escapes quotes properly in command wrapping", () => {
      const driver = new MacosSeatbeltDriver();
      const res = driver.wrapCommand("echo 'hello world'", sampleProfile);
      assert(res.wrappedCommand.includes("'\\''hello world'\\''"));
    });
  });

  describe("Linux Bubblewrap Profile Generation & Command Wrapping", () => {
    it("builds bwrap arguments matching declared write and deny paths", () => {
      const driver = new LinuxBwrapDriver();
      const args = driver.buildBwrapArgs(sampleProfile);

      assert(args.includes("--ro-bind"), "Includes root read-only bind");
      assert(args.includes("--dev"), "Binds /dev");
      assert(args.includes("--proc"), "Mounts /proc");
      assert(args.includes("--tmpfs"), "Mounts tmpfs");
      assert(args.includes("--die-with-parent"), "Includes lifecycle flag");
      assert(args.includes("--cap-drop"), "Drops Linux capabilities");
      assert(args.includes("--share-net"), "Shares network namespace when allowed domains exist");

      // Verify bind mounts for writable paths
      const bindIdx1 = args.indexOf("--bind");
      assert(bindIdx1 !== -1, "Contains --bind argument for writable paths");
      assert(args.includes("/workspace/project"), "Contains workspace path");

      // Verify tmpfs overlays for denied paths
      assert(args.includes("/workspace/project/.easy-agent/settings.json"), "Masks denied path with tmpfs");
    });

    it("sets --unshare-net when no network domains are permitted", () => {
      const driver = new LinuxBwrapDriver();
      const args = driver.buildBwrapArgs(sampleIsolatedProfile);
      assert(args.includes("--unshare-net"), "Drops network namespace");
      assert(!args.includes("--share-net"), "Does not share network");
    });

    it("wraps command into bwrap binary execution", () => {
      const driver = new LinuxBwrapDriver();
      const res = driver.wrapCommand("npm test", sampleProfile);
      assert(res.wrappedCommand.startsWith("bwrap --ro-bind / /"));
      assert(res.wrappedCommand.includes("/bin/bash -lc 'npm test'"));
      assert(res.profile.includes("--ro-bind / /"));
    });
  });

  describe("Linux Container Fallback Driver", () => {
    it("builds container arguments with volume bindings", () => {
      const driver = new LinuxContainerDriver();
      const args = driver.buildContainerArgs(sampleProfile);

      assert(args.includes("run"), "Includes container run subcommand");
      assert(args.includes("--rm"), "Includes ephemeral cleanup flag");
      assert(args.includes("--net=bridge"), "Includes network bridge");
      assert(args.includes("-v"), "Includes volume mount flag");
      assert(args.includes("/workspace/project:/workspace/project:rw"), "Mounts writable volume with rw");
      assert(
        args.includes("/workspace/project/.easy-agent/settings.json:/workspace/project/.easy-agent/settings.json:ro"),
        "Mounts denied volume with ro",
      );
    });

    it("sets --net=none when network is restricted", () => {
      const driver = new LinuxContainerDriver();
      const args = driver.buildContainerArgs(sampleIsolatedProfile);
      assert(args.includes("--net=none"), "Sets isolated network mode");
    });

    it("wraps command into container execution line", () => {
      const driver = new LinuxContainerDriver();
      const res = driver.wrapCommand("pytest tests/", sampleProfile);
      assert(res.wrappedCommand.includes("run --rm -i"));
      assert(res.wrappedCommand.includes("/bin/sh -c 'pytest tests/'"));
    });
  });

  describe("Windows Token & ACL Driver", () => {
    it("compiles structured policy configuration for Windows", () => {
      const driver = new WindowsTokenDriver();
      const policy = driver.compileProfile(sampleProfile);

      assert(policy.includes("[AllowWritePaths]"), "Includes AllowWrite section");
      assert(policy.includes("/workspace/project"), "Lists workspace in allowed paths");
      assert(policy.includes("[DenyWritePaths]"), "Includes DenyWrite section");
      assert(policy.includes("[NetworkAllowed]"), "Includes NetworkAllowed section");
      assert(policy.includes("True"), "Network is allowed");
    });

    it("wraps command into PowerShell invocation with policy assertions", () => {
      const driver = new WindowsTokenDriver();
      const res = driver.wrapCommand("npm run build", sampleProfile);

      assert(res.wrappedCommand.startsWith("powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass"));
      assert(res.wrappedCommand.includes("npm run build"));
      assert(res.profile.includes("[AllowWritePaths]"));
    });

    it("escapes apostrophes and special characters in PowerShell script", () => {
      const driver = new WindowsTokenDriver();
      const res = driver.wrapCommand("git commit -m 'feat: update'", sampleProfile);
      assert(res.wrappedCommand.includes("feat: update"));
    });
  });

  describe("Integrated wrapWithSandbox Dispatcher", () => {
    it("delegates to specified custom driver", () => {
      const customDriver = new NoopSandboxDriver();
      const res = wrapWithSandbox("ls -la", sampleProfile, customDriver);
      assert.strictEqual(res.wrappedCommand, "ls -la");
      assert.strictEqual(res.profile, "");
    });

    it("delegates to active platform driver when driver omitted", () => {
      const res = wrapWithSandbox("whoami", sampleProfile);
      assert(typeof res.wrappedCommand === "string");
      assert(res.wrappedCommand.length > 0);
      assert(typeof res.profile === "string");
    });
  });

  describe("Profile Builder Hardened System & Secret Boundaries", () => {
    it("includes workspace, tmp, and default system denies in built profile", () => {
      const cwd = process.cwd();
      const resolved = resolveSandboxSettings(
        {
          enabled: true,
          filesystem: {
            allowWrite: [path.join(cwd, "custom-write")],
            denyWrite: [path.join(cwd, "custom-deny")],
          },
          network: {
            allowedDomains: ["api.openai.com"],
          },
        },
        {},
      );

      const profile = buildSandboxProfile({
        cwd,
        settings: resolved,
        permissions: {
          allow: ["Edit(./allowed-dir/**)", "WebFetch(domain:example.com)"],
          deny: ["Edit(./denied-dir/**)", "WebFetch(domain:blocked.com)"],
        },
      });

      assert(profile.filesystem.allowWrite.length > 0, "allowWrite is populated");
      assert(profile.filesystem.denyWrite.length > 0, "denyWrite is populated");
      assert(profile.network.allowedDomains.includes("api.openai.com"), "Settings domain allowed");
      assert(profile.network.allowedDomains.includes("example.com"), "Permission rule domain allowed");
      assert(profile.network.deniedDomains.includes("blocked.com"), "Permission rule domain denied");
    });
  });
});
