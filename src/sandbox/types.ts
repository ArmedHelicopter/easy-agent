/**
 * Type definitions for the sandbox subsystem.
 *
 * Two concept layers, intentionally separated:
 *
 *   1. SandboxSettings  — what the user writes in settings.json. Strings
 *                         and bools, no derivation logic. Loader returns
 *                         this verbatim.
 *
 *   2. SandboxProfile   — what the runtime feeds into platform sandbox drivers.
 *                         Built by `buildProfile.ts` by mixing SandboxSettings
 *                         with the permission rules (Edit/WebFetch) and
 *                         a hardcoded set of always-deny paths. The
 *                         platform drivers read this, NOT the raw settings.
 *
 * Reference: `claude-code-source-code/src/utils/sandbox/sandbox-adapter.ts`
 *   - SandboxSettings  ≈ SettingsJson["sandbox"]
 *   - SandboxProfile   ≈ SandboxRuntimeConfig (the @anthropic-ai/sandbox-runtime input)
 */

export interface SandboxFilesystemSettings {
  allowWrite?: string[];
  denyWrite?: string[];
  allowRead?: string[];
  denyRead?: string[];
}

export interface SandboxNetworkSettings {
  allowedDomains?: string[];
  deniedDomains?: string[];
}

export interface SandboxSettings {
  /** Master switch. Default false — we DON'T sandbox by default; users opt in. */
  enabled?: boolean;
  /**
   * If true and sandboxing is on, Bash commands skip the user-confirmation
   * dialog when no explicit deny/ask rule matches. The sandbox is the
   * safety net. Default true (matches source code).
   */
  autoAllowBashIfSandboxed?: boolean;
  /**
   * If true, the model can pass `dangerouslyDisableSandbox: true` to escape
   * the sandbox for one command. If false, that flag is ignored — the
   * sandbox always wraps Bash. Default true (matches source code).
   */
  allowUnsandboxedCommands?: boolean;
  /**
   * Wildcard prefixes for commands that should NEVER be sandboxed. Used
   * for things like `docker:*` and `make:*` that need raw filesystem
   * access. NOT a security boundary — it's a UX escape hatch.
   * See source code's `shouldUseSandbox.ts:18` NOTE comment.
   */
  excludedCommands?: string[];
  filesystem?: SandboxFilesystemSettings;
  network?: SandboxNetworkSettings;
}

/**
 * Concrete profile to feed into sandbox drivers. All paths are absolute.
 * Platform drivers convert this into SBPL, bwrap arguments, or token policies.
 */
export interface SandboxProfile {
  filesystem: {
    allowWrite: string[];
    denyWrite: string[];
    allowRead: string[];
    denyRead: string[];
  };
  network: {
    allowedDomains: string[];
    deniedDomains: string[];
  };
}

/**
 * Result of wrapping a command with a sandbox driver.
 */
export interface WrapWithSandboxResult {
  /** The final executable command-line to execute in child_process.spawn. */
  wrappedCommand: string;
  /** Generated isolation configuration string (SBPL, bwrap args, or token config). */
  profile: string;
  /** Environment variables required by the sandbox driver (if any). */
  env?: Record<string, string>;
}

/**
 * Options for spawning sandboxed processes.
 */
export interface SandboxSpawnOptions {
  cwd?: string;
  env?: Record<string, string>;
  timeout?: number;
  signal?: AbortSignal;
}

/**
 * Result of sandboxed execution.
 */
export interface SandboxExecutionResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  killed?: boolean;
}

/**
 * Polymorphic cross-platform sandbox driver contract.
 */
export interface SandboxDriver {
  readonly name: "macos-seatbelt" | "linux-bwrap" | "linux-container" | "windows-token" | "noop" | string;
  readonly platform: NodeJS.Platform | "darwin" | "linux" | "win32" | string;
  isAvailable(): boolean;
  getUnavailableReason(): string | undefined;
  compileProfile?(profile: SandboxProfile): string;
  wrapCommand(command: string, profile: SandboxProfile): Promise<WrapWithSandboxResult> | WrapWithSandboxResult;
  execute?(
    command: string,
    profile: SandboxProfile,
    options?: SandboxSpawnOptions,
  ): Promise<SandboxExecutionResult>;
}

/** Reasons why the sandbox cannot run on the current host. */
export type SandboxUnavailableReason =
  | { kind: "platform"; platform: NodeJS.Platform }
  | { kind: "missingBinary"; binary: string }
  | { kind: "unsupported"; reason: string };
