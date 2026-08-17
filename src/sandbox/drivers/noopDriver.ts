import type {
  SandboxDriver,
  SandboxExecutionResult,
  SandboxProfile,
  SandboxSpawnOptions,
  WrapWithSandboxResult,
} from "../types.js";

export class NoopSandboxDriver implements SandboxDriver {
  readonly name = "noop" as const;
  readonly platform = process.platform;

  isAvailable(): boolean {
    return false;
  }

  getUnavailableReason(): string | undefined {
    return `Sandbox execution is not supported on platform: ${process.platform}.`;
  }

  compileProfile(_profile: SandboxProfile): string {
    return "";
  }

  wrapCommand(command: string, _profile: SandboxProfile): WrapWithSandboxResult {
    return {
      wrappedCommand: command,
      profile: "",
    };
  }

  async execute(
    _command: string,
    _profile: SandboxProfile,
    _options: SandboxSpawnOptions = {},
  ): Promise<SandboxExecutionResult> {
    return {
      exitCode: 1,
      stdout: "",
      stderr: this.getUnavailableReason() || "Sandbox execution not supported.",
      killed: false,
    };
  }
}
