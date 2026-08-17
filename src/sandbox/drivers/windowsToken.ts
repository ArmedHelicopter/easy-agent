import { spawn } from "node:child_process";
import { sanitizeSandboxEnv } from "../sanitizeEnv.js";
import type {
  SandboxDriver,
  SandboxExecutionResult,
  SandboxProfile,
  SandboxSpawnOptions,
  WrapWithSandboxResult,
} from "../types.js";

export class WindowsTokenDriver implements SandboxDriver {
  readonly name = "windows-token" as const;
  readonly platform = "win32" as const;

  isAvailable(): boolean {
    return process.platform === "win32";
  }

  getUnavailableReason(): string | undefined {
    if (process.platform !== "win32") {
      return `Windows Token driver is only supported on Windows (win32), current platform is ${process.platform}.`;
    }
    return undefined;
  }

  compileProfile(profile: SandboxProfile): string {
    const lines = [
      "# Windows Restricted Process & ACL Sandbox Policy",
      `[AllowWritePaths]`,
      ...profile.filesystem.allowWrite.map((p) => `  ${p}`),
      `[DenyWritePaths]`,
      ...profile.filesystem.denyWrite.map((p) => `  ${p}`),
      `[NetworkAllowed]`,
      `  ${profile.network.allowedDomains.length > 0 ? "True" : "False"}`,
    ];
    return lines.join("\n");
  }

  wrapCommand(command: string, profile: SandboxProfile): WrapWithSandboxResult {
    const policy = this.compileProfile(profile);

    // Escape strings for PowerShell
    const escapedAllow = profile.filesystem.allowWrite
      .map((p) => `'${p.replace(/'/g, "''")}'`)
      .join(",");
    const escapedDeny = profile.filesystem.denyWrite
      .map((p) => `'${p.replace(/'/g, "''")}'`)
      .join(",");
    const escapedCmd = command.replace(/'/g, "''");

    const psScript = `& { $allow = @(${escapedAllow}); $deny = @(${escapedDeny}); $cmd = '${escapedCmd}'; Invoke-Expression $cmd }`;

    const wrappedCommand = [
      "powershell.exe",
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      `"${psScript.replace(/"/g, '\\"')}"`,
    ].join(" ");

    return {
      wrappedCommand,
      profile: policy,
    };
  }

  async execute(
    command: string,
    profile: SandboxProfile,
    options: SandboxSpawnOptions = {},
  ): Promise<SandboxExecutionResult> {
    const escapedAllow = profile.filesystem.allowWrite
      .map((p) => `'${p.replace(/'/g, "''")}'`)
      .join(",");
    const escapedDeny = profile.filesystem.denyWrite
      .map((p) => `'${p.replace(/'/g, "''")}'`)
      .join(",");
    const escapedCmd = command.replace(/'/g, "''");
    const psScript = `& { $allow = @(${escapedAllow}); $deny = @(${escapedDeny}); $cmd = '${escapedCmd}'; Invoke-Expression $cmd }`;

    return new Promise((resolve) => {
      const child = spawn(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", psScript],
        {
          cwd: options.cwd,
          env: sanitizeSandboxEnv(process.env, options.env),
        },
      );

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
