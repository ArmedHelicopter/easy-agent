import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import { sanitizeSandboxEnv } from "../sanitizeEnv.js";
import type {
  SandboxDriver,
  SandboxExecutionResult,
  SandboxProfile,
  SandboxSpawnOptions,
  WrapWithSandboxResult,
} from "../types.js";

function shellQuoteSingle(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export class LinuxBwrapDriver implements SandboxDriver {
  readonly name = "linux-bwrap" as const;
  readonly platform = "linux" as const;

  private static checkBinary(): boolean {
    if (process.platform !== "linux") return false;
    try {
      execFileSync("which", ["bwrap"], {
        stdio: ["ignore", "ignore", "ignore"],
      });
      return true;
    } catch {
      return fs.existsSync("/usr/bin/bwrap") || fs.existsSync("/bin/bwrap");
    }
  }

  isAvailable(): boolean {
    if (process.platform !== "linux") return false;
    return LinuxBwrapDriver.checkBinary();
  }

  getUnavailableReason(): string | undefined {
    if (process.platform !== "linux") {
      return `Linux Bubblewrap driver is only supported on Linux, current platform is ${process.platform}.`;
    }
    if (!LinuxBwrapDriver.checkBinary()) {
      return "bwrap binary not found in PATH (/usr/bin/bwrap).";
    }
    return undefined;
  }

  compileProfile(profile: SandboxProfile): string {
    const args = this.buildBwrapArgs(profile);
    return args.join(" ");
  }

  buildBwrapArgs(profile: SandboxProfile): string[] {
    const args: string[] = [
      "--ro-bind",
      "/",
      "/",
      "--dev",
      "/dev",
      "--proc",
      "/proc",
      "--tmpfs",
      "/tmp",
      "--tmpfs",
      "/var/tmp",
      "--die-with-parent",
      "--cap-drop",
      "ALL",
    ];

    // Network isolation
    if (profile.network.allowedDomains.length > 0) {
      args.push("--share-net");
    } else {
      args.push("--unshare-net");
    }

    // Explicit writable directories
    for (const allowPath of profile.filesystem.allowWrite) {
      if (allowPath) {
        args.push("--bind", allowPath, allowPath);
      }
    }

    // Explicit denied directories (overlay read-only tmpfs or mask regular files with /dev/null)
    for (const denyPath of profile.filesystem.denyWrite) {
      if (!denyPath) continue;
      try {
        const stat = fs.existsSync(denyPath) ? fs.statSync(denyPath) : null;
        if (stat && stat.isFile()) {
          // For regular files, mask with read-only /dev/null to avoid tmpfs directory error
          args.push("--ro-bind", "/dev/null", denyPath);
        } else {
          args.push("--tmpfs", denyPath);
        }
      } catch {
        args.push("--tmpfs", denyPath);
      }
    }

    return args;
  }

  wrapCommand(command: string, profile: SandboxProfile): WrapWithSandboxResult {
    const args = this.buildBwrapArgs(profile);
    const profileStr = args.join(" ");
    const wrappedCommand = ["bwrap", ...args, "/bin/bash", "-lc", shellQuoteSingle(command)].join(
      " ",
    );

    return {
      wrappedCommand,
      profile: profileStr,
    };
  }

  async execute(
    command: string,
    profile: SandboxProfile,
    options: SandboxSpawnOptions = {},
  ): Promise<SandboxExecutionResult> {
    const args = this.buildBwrapArgs(profile);

    return new Promise((resolve) => {
      const child = spawn("bwrap", [...args, "/bin/bash", "-lc", command], {
        cwd: options.cwd,
        env: sanitizeSandboxEnv(process.env, options.env),
      });

      let stdout = "";
      let stderr = "";
      let killed = false;

      let timeoutId: NodeJS.Timeout | undefined;
      if (options.timeout) {
        timeoutId = setTimeout(() => {
          killed = true;
          child.kill();
        }, options.timeout);
      }

      if (options.signal) {
        options.signal.addEventListener(
          "abort",
          () => {
            killed = true;
            if (timeoutId) clearTimeout(timeoutId);
            child.kill();
          },
          { once: true },
        );
      }

      child.stdout?.on("data", (d: Buffer | string) => {
        stdout += d.toString();
      });
      child.stderr?.on("data", (d: Buffer | string) => {
        stderr += d.toString();
      });

      child.on("close", (exitCode) => {
        if (timeoutId) clearTimeout(timeoutId);
        resolve({ exitCode, stdout, stderr, killed });
      });

      child.on("error", (err) => {
        if (timeoutId) clearTimeout(timeoutId);
        resolve({ exitCode: 1, stdout, stderr: `${stderr}\n${err.message}`, killed });
      });
    });
  }
}
