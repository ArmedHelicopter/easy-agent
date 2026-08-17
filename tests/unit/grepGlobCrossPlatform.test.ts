import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import { grepTool } from "../../src/tools/grepTool.js";
import { globTool } from "../../src/tools/globTool.js";
import { toolResultText, type ToolContext } from "../../src/tools/Tool.js";

describe("DEF-09: Cross-Platform Grep and Glob Tool Portability", () => {
  it("globTool matches files across nested directory structures", async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-glob-unit-"));
    try {
      await fs.mkdir(path.join(tempDir, "src", "nested"), { recursive: true });
      await fs.writeFile(path.join(tempDir, "src", "index.ts"), "export const a = 1;");
      await fs.writeFile(path.join(tempDir, "src", "nested", "deep.ts"), "export const b = 2;");
      await fs.writeFile(path.join(tempDir, "README.md"), "# Readme");

      const context: ToolContext = {
        cwd: tempDir,
      };

      const result = await globTool.call({ pattern: "**/*.ts", path: "." }, context);
      const text = toolResultText(result.content);

      assert.strictEqual(result.isError, undefined);
      assert.ok(text.includes("index.ts"), "Finds index.ts");
      assert.ok(text.includes("deep.ts"), "Finds deep.ts in nested dir");
      assert.ok(!text.includes("README.md"), "Does not match README.md");
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("grepTool searches file contents and returns matching lines", async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-grep-unit-"));
    try {
      await fs.mkdir(path.join(tempDir, "src"), { recursive: true });
      await fs.writeFile(
        path.join(tempDir, "src", "app.ts"),
        "function startServer() {\n  const secret_target_key = 'alpha';\n  return secret_target_key;\n}",
      );

      const context: ToolContext = {
        cwd: tempDir,
      };

      const result = await grepTool.call({ pattern: "secret_target_key", path: "." }, context);
      const text = toolResultText(result.content);

      assert.strictEqual(result.isError, undefined);
      assert.ok(text.includes("app.ts"));
      assert.ok(text.includes("secret_target_key = 'alpha'"));
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  });
});
