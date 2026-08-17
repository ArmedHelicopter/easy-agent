import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import ts from "typescript";

function getAllSourceFiles(dir: string): string[] {
  let results: string[] = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results = results.concat(getAllSourceFiles(fullPath));
    } else if (entry.isFile() && (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx"))) {
      results.push(path.normalize(fullPath));
    }
  }
  return results;
}

function resolveImportPath(currentFile: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) {
    return null;
  }
  let resolved = path.resolve(path.dirname(currentFile), specifier);
  if (resolved.endsWith(".js") || resolved.endsWith(".mjs") || resolved.endsWith(".jsx")) {
    resolved = resolved.slice(0, resolved.lastIndexOf("."));
  }

  const candidates = [
    resolved + ".ts",
    resolved + ".tsx",
    path.join(resolved, "index.ts"),
    path.join(resolved, "index.tsx"),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return path.normalize(candidate);
    }
  }

  return null;
}

function extractStaticImports(filePath: string): string[] {
  const content = fs.readFileSync(filePath, "utf-8");
  const sourceFile = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

  const imports: string[] = [];

  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      // Ignore type-only imports (e.g. import type { ... })
      if (statement.importClause?.isTypeOnly) {
        continue;
      }
      if (ts.isStringLiteral(statement.moduleSpecifier)) {
        const specifier = statement.moduleSpecifier.text;
        const target = resolveImportPath(filePath, specifier);
        if (target) {
          imports.push(target);
        }
      }
    } else if (ts.isExportDeclaration(statement)) {
      // Ignore type-only exports (e.g. export type { ... })
      if (statement.isTypeOnly) {
        continue;
      }
      if (statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
        const specifier = statement.moduleSpecifier.text;
        const target = resolveImportPath(filePath, specifier);
        if (target) {
          imports.push(target);
        }
      }
    }
  }

  return imports;
}

function findCycles(graph: Map<string, Set<string>>): string[][] {
  const visited = new Map<string, number>(); // 0: unvisited, 1: visiting, 2: visited
  const cycles: string[][] = [];
  const pathStack: string[] = [];

  function dfs(node: string) {
    visited.set(node, 1);
    pathStack.push(node);

    const neighbors = graph.get(node) ?? new Set();
    for (const neighbor of neighbors) {
      if (visited.get(neighbor) === 1) {
        const cycleStartIndex = pathStack.indexOf(neighbor);
        cycles.push([...pathStack.slice(cycleStartIndex), neighbor]);
      } else if (!visited.get(neighbor)) {
        dfs(neighbor);
      }
    }

    pathStack.pop();
    visited.set(node, 2);
  }

  for (const node of graph.keys()) {
    if (!visited.get(node)) {
      dfs(node);
    }
  }

  return cycles;
}

describe("Circular Dependency Elimination", () => {
  const srcDir = path.resolve(process.cwd(), "src");

  it("should have zero static circular dependencies across the entire src/ codebase", () => {
    const files = getAllSourceFiles(srcDir);
    const graph = new Map<string, Set<string>>();

    for (const file of files) {
      const imports = extractStaticImports(file);
      graph.set(file, new Set(imports));
    }

    const cycles = findCycles(graph);
    if (cycles.length > 0) {
      const formatted = cycles
        .map((cycle) => cycle.map((p) => path.relative(srcDir, p).replace(/\\/g, "/")).join(" -> "))
        .join("\n");
      assert.fail(`Detected ${cycles.length} circular dependency cycle(s):\n${formatted}`);
    }

    assert.equal(cycles.length, 0, "Expected 0 static circular dependencies");
  });

  it("should isolate readJsonSettingsFile in src/utils/jsonFile.ts without cycles between sources.ts and settings.ts", () => {
    const sourcesPath = path.normalize(path.join(srcDir, "config", "sources.ts"));
    const settingsPath = path.normalize(path.join(srcDir, "utils", "settings.ts"));
    const jsonFilePath = path.normalize(path.join(srcDir, "utils", "jsonFile.ts"));

    assert.ok(fs.existsSync(jsonFilePath), "src/utils/jsonFile.ts must exist");

    const sourcesImports = extractStaticImports(sourcesPath);
    const settingsImports = extractStaticImports(settingsPath);
    const jsonFileImports = extractStaticImports(jsonFilePath);

    // jsonFile must NOT import sources or settings (it is a leaf)
    assert.ok(!jsonFileImports.includes(sourcesPath), "jsonFile.ts must not import sources.ts");
    assert.ok(!jsonFileImports.includes(settingsPath), "jsonFile.ts must not import settings.ts");

    // sources.ts imports jsonFile.ts and must NOT import settings.ts
    assert.ok(sourcesImports.includes(jsonFilePath), "sources.ts must import jsonFile.ts");
    assert.ok(!sourcesImports.includes(settingsPath), "sources.ts must not import settings.ts");

    // settings.ts imports sources.ts and jsonFile.ts
    assert.ok(settingsImports.includes(sourcesPath), "settings.ts imports sources.ts");
    assert.ok(settingsImports.includes(jsonFilePath), "settings.ts imports jsonFile.ts");
  });
});
