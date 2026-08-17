import { execFileSync, spawn } from "node:child_process";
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

export class LinuxContainerDriver implements SandboxDriver {
  readonly name = "linux-container" as const;
  readonly platform = "linux" as const;

  private static checkBinary(): string | null {
    if (process.platform !== "linux") return null;
    for (const bin of ["docker", "podman"]) {
      try {
        execFileSync("which", [bin], { stdio: ["ignore", "ignore", "ignore"] });
        return bin;
      } catch {
        // continue
      }
    }
    return null;
  }

  isAvailable(): boolean {
    if (process.platform !== "linux") return false;
    return LinuxContainerDriver.checkBinary() !== null;
  }

  getUnavailableReason(): string | undefined {
    if (process.platform !== "linux") {
      return `Linux container driver is only supported on Linux, current platform is ${process.platform}.`;
    }
    if (!LinuxContainerDriver.checkBinary()) {
      return "Neither docker nor podman container runtime found in PATH.";
    }
    return undefined;
  }

  compileProfile(profile: SandboxProfile): string {
    const args = this.buildContainerArgs(profile);
    return args.join(" ");
  }

  buildContainerArgs(profile: SandboxProfile): string[] {
    const args: string[] = ["run", "--rm", "-i"];

    if (profile.network.allowedDomains.length === 0) {
      args.push("--net=none");
    } else {
      args.push("--net=bridge");
    }

    for (const allowPath of profile.filesystem.allowWrite) {
      if (allowPath) {
        args.push("-v", `${allowPath}:${allowPath}:rw`);
      }
    }

    for (const denyPath of profile.filesystem.denyWrite) {
      if (denyPath) {
        args.push("-v", `${denyPath}:${denyPath}:ro`);
      }
    }

    return args;
  }

  wrapCommand(command: string, profile: SandboxProfile): WrapWithSandboxResult {
    const runtime = LinuxContainerDriver.checkBinary() || "docker";
    const args = this.buildContainerArgs(profile);
    const image = process.env.EASY_AGENT_SANDBOX_IMAGE || "alpine:latest";
    const profileStr = `${runtime} ${args.join(" ")} ${image}`;
    const wrappedCommand = [
      runtime,
      ...args,
      image,
      "/bin/sh",
      "-c",
      shellQuoteSingle(command),
    ].join(" ");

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
    const runtime = LinuxContainerDriver.checkBinary() || "docker";
    const args = this.buildContainerArgs(profile);
    const image = process.env.EASY_AGENT_SANDBOX_IMAGE || "alpine:latest";

    return new Promise((resolve) => {
      const child = spawn(runtime, [...args, image, "/bin/sh", "-c", command], {
        cwd: options.cwd,
        env: { ...process.env, ...options.env },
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
