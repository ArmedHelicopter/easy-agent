/**
 * Safe shell command AST / tokenizer for read-only command classification (TOOLS-01).
 *
 * Replaces naive regex splitting with a robust lexer and AST validator.
 * Strictly rejects shell injection vectors (semicolons, newlines, command substitutions,
 * subshells, redirections, background operators) and destructive command flags.
 */

// Base commands considered safe when run without side-effect flags or redirection
const SAFE_BASE_COMMANDS = new Set(["ls", "cat", "grep", "pwd", "which", "head", "tail", "wc"]);

// Git subcommands considered safe when run without output redirection/writing flags
const SAFE_GIT_SUBCOMMANDS = new Set(["status", "log", "diff", "show"]);

// Flags that turn read-only tools into arbitrary command execution or disk mutation
const DANGEROUS_FIND_FLAGS = new Set([
  "-exec",
  "-execdir",
  "-ok",
  "-okdir",
  "-delete",
  "-fprint",
  "-fprintf",
  "-fls",
  "-fprint0",
]);

const DANGEROUS_FD_FLAGS = new Set(["-x", "--exec", "-X", "--exec-batch", "--delete"]);

/**
 * Tokenize a shell command string into pipeline segments.
 * Top-level allowed operators between subcommands are: '&&', '||', '|'.
 * If the command contains semicolons, newlines, background operators, command substitutions,
 * subshells, redirections, or unbalanced quotes, tokenization fails (returns null).
 */
export function parseAndValidateShellCommand(command: string): string[][] | null {
  if (typeof command !== "string") return null;
  const trimmed = command.trim();
  if (!trimmed) return null;

  const segments: string[][] = [];
  let currentSegmentTokens: string[] = [];
  let currentToken = "";
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let hasToken = false;
  let hasPendingBinaryOp = false;

  let i = 0;
  const len = trimmed.length;

  while (i < len) {
    const ch = trimmed[i];

    // 1. Backtick command substitution: forbidden anywhere (even inside double quotes)
    if (ch === "`") {
      return null;
    }

    // 2. Handling single quotes: '...'
    if (ch === "'" && !inDoubleQuote) {
      inSingleQuote = !inSingleQuote;
      hasToken = true;
      hasPendingBinaryOp = false;
      i++;
      continue;
    }

    // Inside single quotes: all characters are literal
    if (inSingleQuote) {
      currentToken += ch;
      hasToken = true;
      hasPendingBinaryOp = false;
      i++;
      continue;
    }

    // 3. Backslash escaping outside single quotes
    if (ch === "\\") {
      if (i + 1 >= len) {
        // Trailing backslash -> syntax error / incomplete
        return null;
      }
      const next = trimmed[i + 1];
      if (inDoubleQuote) {
        // In double quotes, backslash only escapes $, `, ", \, and newline
        if (next === "$" || next === "`" || next === '"' || next === "\\" || next === "\n") {
          currentToken += next;
          i += 2;
          hasToken = true;
          hasPendingBinaryOp = false;
          continue;
        } else {
          currentToken += "\\" + next;
          i += 2;
          hasToken = true;
          hasPendingBinaryOp = false;
          continue;
        }
      } else {
        currentToken += next;
        i += 2;
        hasToken = true;
        hasPendingBinaryOp = false;
        continue;
      }
    }

    // 4. Double quotes: "..."
    if (ch === '"' && !inSingleQuote) {
      inDoubleQuote = !inDoubleQuote;
      hasToken = true;
      hasPendingBinaryOp = false;
      i++;
      continue;
    }

    // Inside double quotes: check for command substitution $() or $(( or parameter expansion ${}
    if (inDoubleQuote) {
      if (ch === "$" && i + 1 < len) {
        const next = trimmed[i + 1];
        if (next === "(" || next === "{" || next === "`") {
          // Command substitution $(...), parameter expansion ${...}, or arithmetic $((...)) inside double quotes
          return null;
        }
      }
      currentToken += ch;
      hasToken = true;
      hasPendingBinaryOp = false;
      i++;
      continue;
    }

    // 5. Unquoted checks:

    // Command substitution $(...), parameter expansion ${...}, arithmetic $((...), or process substitution <(...), >(...)
    if (ch === "$" && i + 1 < len) {
      const next = trimmed[i + 1];
      if (next === "(" || next === "{" || next === "`") {
        return null;
      }
    }
    if ((ch === "<" || ch === ">") && i + 1 < len && trimmed[i + 1] === "(") {
      return null;
    }

    // Statement separators: ; \n \r
    if (ch === ";" || ch === "\n" || ch === "\r") {
      return null;
    }

    // Subshell or grouping braces: ( ) { }
    if (ch === "(" || ch === ")" || ch === "{" || ch === "}") {
      return null;
    }

    // Redirections: > or <
    if (ch === ">" || ch === "<") {
      return null;
    }

    // Background or Logical AND: & vs &&
    if (ch === "&") {
      if (i + 1 < len && trimmed[i + 1] === "&") {
        // && operator
        if (hasToken) {
          currentSegmentTokens.push(currentToken);
          currentToken = "";
          hasToken = false;
        }
        if (currentSegmentTokens.length === 0) return null; // e.g. leading &&
        segments.push(currentSegmentTokens);
        currentSegmentTokens = [];
        hasPendingBinaryOp = true;
        i += 2;
        continue;
      } else {
        // Single & (background or &> etc.) -> forbidden
        return null;
      }
    }

    // Pipe or Logical OR: | vs ||
    if (ch === "|") {
      if (i + 1 < len && trimmed[i + 1] === "|") {
        // || operator
        if (hasToken) {
          currentSegmentTokens.push(currentToken);
          currentToken = "";
          hasToken = false;
        }
        if (currentSegmentTokens.length === 0) return null;
        segments.push(currentSegmentTokens);
        currentSegmentTokens = [];
        hasPendingBinaryOp = true;
        i += 2;
        continue;
      } else if (i + 1 < len && trimmed[i + 1] === "&") {
        // |& redirection
        return null;
      } else {
        // Single | (pipe operator)
        if (hasToken) {
          currentSegmentTokens.push(currentToken);
          currentToken = "";
          hasToken = false;
        }
        if (currentSegmentTokens.length === 0) return null;
        segments.push(currentSegmentTokens);
        currentSegmentTokens = [];
        hasPendingBinaryOp = true;
        i += 1;
        continue;
      }
    }

    // Whitespace: word boundary
    if (/\s/.test(ch)) {
      if (hasToken) {
        currentSegmentTokens.push(currentToken);
        currentToken = "";
        hasToken = false;
      }
      i++;
      continue;
    }

    // Normal character
    currentToken += ch;
    hasToken = true;
    hasPendingBinaryOp = false;
    i++;
  }

  // Unclosed quotes or trailing binary operator
  if (inSingleQuote || inDoubleQuote || hasPendingBinaryOp) {
    return null;
  }

  if (hasToken) {
    currentSegmentTokens.push(currentToken);
    currentToken = "";
    hasToken = false;
  }

  if (currentSegmentTokens.length > 0) {
    segments.push(currentSegmentTokens);
  }

  if (segments.length === 0) {
    return null;
  }

  return segments;
}

export function isDangerousSedScript(script: string): boolean {
  const trimmed = script.trim();
  if (!trimmed) return false;

  // 1. Check for substitution commands with `e`, `w`, or `W` flags
  const sPattern = /\bs([^a-zA-Z0-9\s\\])((?:\\.|(?!\1).)*)\1((?:\\.|(?!\1).)*)\1([a-zA-Z0-9]*)/g;
  let match: RegExpExecArray | null;
  while ((match = sPattern.exec(trimmed)) !== null) {
    const flags = match[4] || "";
    if (flags.includes("e") || flags.includes("E") || flags.includes("w") || flags.includes("W")) {
      return true;
    }
  }
  const stripped = trimmed.replace(sPattern, "");

  // 2. In the remaining script, check for `e` execute command or `w`/`W` write command or `r`/`R`/`a`/`i`/`c` commands
  if (/(?:^|[;\n{}\d$,/])\s*[eEwWrRaAiIcC](?:\s+|\\|$)/.test(stripped)) {
    return true;
  }
  if (/\/[^\n\/]*\/\s*[eEwWrRaAiIcC](?:\s+|\\|$)/.test(stripped)) {
    return true;
  }
  if (/(?:^|\s)[eEwWrRaAiIcC](?:\s|\\|$)/.test(stripped)) {
    return true;
  }
  return false;
}

/**
 * Validate whether a single segmented command (argv) is a safe read-only invocation.
 */
export function isSafeCommandSegment(argv: string[]): boolean {
  if (!argv || argv.length === 0) return false;

  const rawCmd = argv[0];
  if (!rawCmd) return false;

  // Extract base command name (e.g. /usr/bin/git -> git, ls.exe -> ls)
  let baseCmd = rawCmd.replace(/\\/g, "/");
  const lastSlash = baseCmd.lastIndexOf("/");
  if (lastSlash !== -1) {
    baseCmd = baseCmd.slice(lastSlash + 1);
  }
  baseCmd = baseCmd.replace(/\.exe$/i, "").toLowerCase();

  // Control keywords forbidden as commands
  const controlKeywords = new Set([
    "if",
    "then",
    "else",
    "elif",
    "fi",
    "for",
    "while",
    "until",
    "case",
    "esac",
    "select",
    "function",
    "do",
    "done",
    "eval",
    "exec",
    "source",
    ".",
  ]);
  if (controlKeywords.has(baseCmd)) {
    return false;
  }

  if (baseCmd === "git") {
    // Check all arguments across the entire invocation for execution / dangerous flags
    for (let j = 1; j < argv.length; j++) {
      const arg = argv[j];
      if (
        arg === "-c" ||
        arg.startsWith("-c") ||
        arg === "--config-env" ||
        arg.startsWith("--config-env=") ||
        arg === "--exec-path" ||
        arg.startsWith("--exec-path=") ||
        arg === "-p" ||
        arg === "--paginate" ||
        arg === "--upload-pack" ||
        arg.startsWith("--upload-pack=") ||
        arg === "--receive-pack" ||
        arg.startsWith("--receive-pack=") ||
        arg === "--output" ||
        arg.startsWith("--output=") ||
        arg === "-o"
      ) {
        return false;
      }
    }

    // Parse git invocation: git [global-flags] <subcommand> [args]
    let subCmdIndex = 1;
    while (subCmdIndex < argv.length) {
      const arg = argv[subCmdIndex];
      if (arg === "-C") {
        subCmdIndex += 2; // skip -C <dir>
        continue;
      }
      if (arg.startsWith("-C")) {
        subCmdIndex += 1;
        continue;
      }
      if (arg.startsWith("-")) {
        subCmdIndex += 1;
        continue;
      }
      break;
    }

    if (subCmdIndex >= argv.length) {
      return false; // bare `git` with no subcommand or only global flags
    }

    const subCmd = argv[subCmdIndex].toLowerCase();
    if (!SAFE_GIT_SUBCOMMANDS.has(subCmd)) {
      return false; // git push, git commit, git checkout, etc. are NOT read-only
    }

    return true;
  }

  if (baseCmd === "rg") {
    for (let j = 1; j < argv.length; j++) {
      const arg = argv[j];
      if (
        arg === "--pre" ||
        arg.startsWith("--pre=") ||
        arg === "--pre-glob" ||
        arg.startsWith("--pre-glob=") ||
        arg === "--hostname-bin" ||
        arg.startsWith("--hostname-bin=")
      ) {
        return false;
      }
    }
    return true;
  }

  if (baseCmd === "find") {
    for (let j = 1; j < argv.length; j++) {
      const arg = argv[j];
      if (DANGEROUS_FIND_FLAGS.has(arg)) return false;
      if (
        arg.startsWith("-exec") ||
        arg.startsWith("-ok") ||
        arg.startsWith("-delete") ||
        arg.startsWith("-fprint") ||
        arg.startsWith("-fprintf") ||
        arg.startsWith("-fls")
      ) {
        return false;
      }
    }
    return true;
  }

  if (baseCmd === "fd") {
    for (let j = 1; j < argv.length; j++) {
      const arg = argv[j];
      if (
        DANGEROUS_FD_FLAGS.has(arg) ||
        arg.startsWith("-x") ||
        arg.startsWith("-X") ||
        arg.startsWith("--exec") ||
        arg.startsWith("--exec-batch") ||
        arg.startsWith("--delete")
      ) {
        return false;
      }
    }
    return true;
  }

  if (baseCmd === "sed") {
    for (let j = 1; j < argv.length; j++) {
      const arg = argv[j];
      if (
        arg === "-i" ||
        arg.startsWith("-i") ||
        arg === "--in-place" ||
        arg.startsWith("--in-place=")
      ) {
        return false;
      }
      if (arg === "-f" || arg.startsWith("-f") || arg === "--file" || arg.startsWith("--file=")) {
        return false;
      }
      if (arg === "-e" || arg === "--expression") {
        j++;
        if (j < argv.length && isDangerousSedScript(argv[j])) {
          return false;
        }
        continue;
      }
      if (arg.startsWith("-e") || arg.startsWith("--expression=")) {
        const script = arg.startsWith("-e") ? arg.slice(2) : arg.slice("--expression=".length);
        if (isDangerousSedScript(script)) {
          return false;
        }
        continue;
      }
      if (!arg.startsWith("-")) {
        if (isDangerousSedScript(arg)) {
          return false;
        }
      }
    }
    return true;
  }

  if (SAFE_BASE_COMMANDS.has(baseCmd)) {
    return true;
  }

  return false;
}

/**
 * Determine if a shell command is strictly read-only.
 */
export function isReadOnlyCommand(command: string): boolean {
  if (typeof command !== "string") return false;
  const segments = parseAndValidateShellCommand(command);
  if (!segments || segments.length === 0) return false;
  return segments.every((segment) => isSafeCommandSegment(segment));
}
