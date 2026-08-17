import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as os from "node:os";
import * as path from "node:path";
import { expandHome, resolveSafePath } from "../../src/tools/pathUtils.js";

describe("Unit: DEF-23 Cross-Platform expandHome and Path Utilities", () => {
  it("expands home directory correctly even when process.env.HOME is unset", () => {
    const originalHome = process.env.HOME;
    try {
      delete process.env.HOME;

      const expectedHome = os.homedir();
      assert.ok(expectedHome, "os.homedir() must return a valid path");

      assert.equal(expandHome("~"), expectedHome);
      assert.equal(expandHome("~/foo/bar.txt"), path.join(expectedHome, "foo/bar.txt"));
      assert.equal(expandHome("~\\foo\\bar.txt"), path.join(expectedHome, "foo\\bar.txt"));
      assert.equal(expandHome("src/index.ts"), "src/index.ts");
      assert.equal(expandHome(""), "");
    } finally {
      if (originalHome !== undefined) {
        process.env.HOME = originalHome;
      }
    }
  });

  it("resolves safe path with tilde expansion to absolute filesystem paths", () => {
    const originalHome = process.env.HOME;
    try {
      delete process.env.HOME;
      const cwd = process.cwd();
      const resolved = resolveSafePath("~/project/file.ts", cwd);
      assert.equal(resolved, path.resolve(os.homedir(), "project/file.ts"));
    } finally {
      if (originalHome !== undefined) {
        process.env.HOME = originalHome;
      }
    }
  });

  it("still expands ~ when both HOME and USERPROFILE env vars are missing", () => {
    const originalHome = process.env.HOME;
    const originalProfile = process.env.USERPROFILE;
    try {
      delete process.env.HOME;
      delete process.env.USERPROFILE;
      const expected = os.homedir();
      assert.ok(expected.length > 0, "os.homedir() must not collapse to empty");
      assert.equal(expandHome("~"), expected);
      assert.notEqual(expandHome("~"), path.sep);
      assert.notEqual(expandHome("~/x"), path.join(path.sep, "x"));
    } finally {
      if (originalHome !== undefined) process.env.HOME = originalHome;
      if (originalProfile !== undefined) process.env.USERPROFILE = originalProfile;
    }
  });

  it("leaves non-tilde and already-absolute paths unchanged", () => {
    assert.equal(expandHome("C:\\Users\\alice\\file.txt"), "C:\\Users\\alice\\file.txt");
    assert.equal(expandHome("/usr/local/bin"), "/usr/local/bin");
    assert.equal(expandHome("./relative"), "./relative");
    assert.equal(expandHome(""), "");
  });
});
