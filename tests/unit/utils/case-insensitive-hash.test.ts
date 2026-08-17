import { describe, it } from "node:test";
import * as assert from "node:assert/strict";
import * as path from "node:path";
import { normalizeCanonicalPath } from "../../../src/utils/paths.js";
import { getProjectPathInfo } from "../../../src/context/memory/memdir.js";
import {
  getProjectKey,
  isProjectTrusted,
  trustProject,
  resetGlobalStateCache,
} from "../../../src/config/globalState.js";

describe("UTILS-02: Cross-Platform Case-Insensitive CWD Normalization", () => {
  it("normalizeCanonicalPath handles Windows/macOS case folding and slash normalization", () => {
    const rawPath = "E:\\AI\\Easy-Agent\\SubDir";
    const normalized = normalizeCanonicalPath(rawPath);

    // Always uses forward slashes
    assert.equal(normalized.includes("\\"), false);

    if (process.platform === "win32" || process.platform === "darwin") {
      assert.equal(normalized, path.resolve(rawPath).split(path.sep).join("/").toLowerCase());
    } else {
      assert.equal(normalized, path.resolve(rawPath).split(path.sep).join("/"));
    }
  });

  it("getProjectPathInfo generates identical projectKey for differently cased cwd paths on Windows/macOS", async () => {
    const cwdUpper = process.platform === "win32" ? "E:\\AI\\easy-agent" : "/Users/TestUser/Easy-Agent";
    const cwdLower = process.platform === "win32" ? "e:\\ai\\easy-agent" : "/users/testuser/easy-agent";

    const infoUpper = await getProjectPathInfo(cwdUpper);
    const infoLower = await getProjectPathInfo(cwdLower);

    if (process.platform === "win32" || process.platform === "darwin") {
      assert.equal(
        infoUpper.projectKey,
        infoLower.projectKey,
        "projectKey SHA256 suffix must match across different path casings on Windows/macOS",
      );
      assert.equal(infoUpper.projectDir, infoLower.projectDir);
    } else {
      // On Linux, paths are strictly case-sensitive
      assert.ok(infoUpper.projectKey);
      assert.ok(infoLower.projectKey);
    }
  });

  it("isProjectTrusted recognizes trust across differently cased directory invocations", async () => {
    resetGlobalStateCache();

    const cwdUpper = process.platform === "win32" ? "C:\\Repo\\ProjectAlpha" : "/Projects/ProjectAlpha";
    const cwdLower = process.platform === "win32" ? "c:\\repo\\projectalpha" : "/projects/projectalpha";
    const subDir = process.platform === "win32" ? "C:\\Repo\\PROJECTALPHA\\src\\nested" : "/Projects/PROJECTALPHA/src/nested";

    await trustProject(cwdUpper);

    if (process.platform === "win32" || process.platform === "darwin") {
      const isLowerTrusted = await isProjectTrusted(cwdLower);
      assert.equal(isLowerTrusted, true, "Lowercase path invocation must be recognized as trusted");

      const isSubDirTrusted = await isProjectTrusted(subDir);
      assert.equal(isSubDirTrusted, true, "Nested subdirectory with varied casing must inherit repo trust");
    } else {
      const isExactTrusted = await isProjectTrusted(cwdUpper);
      assert.equal(isExactTrusted, true);
    }
  });

  it("getProjectKey produces stable forward-slash normalized keys", async () => {
    const testPath = process.platform === "win32" ? "D:\\Dev\\Workspace" : "/opt/dev/workspace";
    const key = await getProjectKey(testPath);
    assert.equal(key.includes("\\"), false);
    if (process.platform === "win32" || process.platform === "darwin") {
      assert.equal(key, key.toLowerCase());
    }
  });
});
