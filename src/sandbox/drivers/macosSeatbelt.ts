import { execFileSync, spawn } from "node:child_process";
import { compileMacosProfile } from "../macosProfile.js";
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

export class MacosSeatbeltDriver implements SandboxDriver {
  readonly name = "macos-seatbelt" as const;
  readonly platform = "darwin" as const;

  private static checkBinary(): boolean {
    if (process.platform !== "darwin") return false;
    try {
      execFileSync("/usr/bin/which", ["sandbox-exec"], {
        stdio: ["ignore", "ignore", "ignore"],
      });
      return true;
    } catch {
      return false;
    }
  }

  isAvailable(): boolean {
    if (process.platform !== "darwin") return false;
    return MacosSeatbeltDriver.checkBinary();
  }

  getUnavailableReason(): string | undefined {
    if (process.platform !== "darwin") {
      return `macOS Seatbelt driver is only supported on macOS (darwin), current platform is ${process.platform}.`;
    }
    if (!MacosSeatbeltDriver.checkBinary()) {
      return "/usr/bin/sandbox-exec is not available on this Mac.";
    }
    return undefined;
  }

  compileProfile(profile: SandboxProfile): string {
    return compileMacosProfile(profile);
  }

  wrapCommand(command: string, profile: SandboxProfile): WrapWithSandboxResult {
    const sbpl = this.compileProfile(profile);
    const wrappedCommand = [
      "/usr/bin/sandbox-exec",
      "-p",
      shellQuoteSingle(sbpl),
      "/bin/bash",
      "-lc",
      shellQuoteSingle(command),
    ].join(" ");

    return {
      wrappedCommand,
      profile: sbpl,
    };
  }

  async execute(
    command: string,
    profile: SandboxProfile,
    options: SandboxSpawnOptions = {},
  ): Promise<SandboxExecutionResult> {
    const sbpl = this.compileProfile(profile);

    return new Promise((resolve) => {
      const child = spawn("/usr/bin/sandbox-exec", ["-p", sbpl, "/bin/bash", "-lc", command], {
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
