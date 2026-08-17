/**
 * Sanitizes host environment variables before passing to sandboxed child processes.
 *
 * Prevents host API keys, cloud credentials, tokens, and secret variables from
 * being leaked to untrusted sandboxed code.
 */

const SENSITIVE_ENV_PATTERNS = [
  /_API_KEY$/i,
  /_SECRET(?:_KEY)?$/i,
  /_TOKEN$/i,
  /^AWS_/i,
  /^GITHUB_/i,
  /^OPENAI_/i,
  /^ANTHROPIC_/i,
  /^GEMINI_/i,
  /^EASY_AGENT_SECRET/i,
];

const SAFE_PASSTHROUGH_VARS = new Set([
  "PATH",
  "Path",
  "PATHEXT",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TERM",
  "TMPDIR",
  "TEMP",
  "TMP",
  "NODE_ENV",
  "EDITOR",
  "TZ",
  "SYSTEMROOT",
  "SystemRoot",
  "WINDIR",
  "windir",
  "COMSPEC",
  "ComSpec",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
]);

export function sanitizeSandboxEnv(
  hostEnv: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
  customEnv?: Record<string, string>,
): Record<string, string> {
  const result: Record<string, string> = {};

  for (const [key, value] of Object.entries(hostEnv)) {
    if (value === undefined) continue;
    if (SAFE_PASSTHROUGH_VARS.has(key)) {
      result[key] = value;
      continue;
    }
    const isSensitive = SENSITIVE_ENV_PATTERNS.some((p) => p.test(key));
    if (!isSensitive) {
      result[key] = value;
    }
  }

  if (customEnv) {
    Object.assign(result, customEnv);
  }

  return result;
}
