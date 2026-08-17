import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyEditToContent,
  applyEditsToContent,
  normalizeLineEndings,
  EditError,
} from "../../src/tools/editCore.js";

describe("DEF-08: Windows CRLF vs LF Line Ending Normalization in EditCore", () => {
  it("normalizes CRLF to LF in normalizeLineEndings", () => {
    assert.strictEqual(normalizeLineEndings("line1\r\nline2\r\nline3"), "line1\nline2\nline3");
  });

  it("applies multi-line edit on CRLF file when model supplies LF line endings", () => {
    const crlfFile = "function hello() {\r\n  console.log('hello');\r\n  return true;\r\n}";
    const edit = {
      old_string: "function hello() {\n  console.log('hello');\n  return true;\n}",
      new_string: "function hello() {\n  console.log('hello world');\n  return false;\n}",
    };

    const result = applyEditToContent(crlfFile, edit);
    assert.strictEqual(result.replacements, 1);
    assert.ok(result.content.includes("\r\n"), "Preserves original CRLF line endings in output");
    assert.strictEqual(
      result.content,
      "function hello() {\r\n  console.log('hello world');\r\n  return false;\r\n}",
    );
  });

  it("applies multi-line edit on standard LF file", () => {
    const lfFile = "function hello() {\n  console.log('hello');\n  return true;\n}";
    const edit = {
      old_string: "console.log('hello');\n  return true;",
      new_string: "console.log('world');\n  return true;",
    };

    const result = applyEditToContent(lfFile, edit);
    assert.strictEqual(result.replacements, 1);
    assert.strictEqual(
      result.content,
      "function hello() {\n  console.log('world');\n  return true;\n}",
    );
  });

  it("handles replace_all on CRLF content", () => {
    const crlfFile = "foo\r\nbar\r\nfoo\r\nbar";
    const edit = {
      old_string: "foo\nbar",
      new_string: "baz\nqux",
      replace_all: true,
    };

    const result = applyEditToContent(crlfFile, edit);
    assert.strictEqual(result.replacements, 2);
    assert.strictEqual(result.content, "baz\r\nqux\r\nbaz\r\nqux");
  });

  it("throws EditError when old_string is not found", () => {
    const content = "const x = 1;\r\nconst y = 2;";
    assert.throws(
      () => {
        applyEditToContent(content, {
          old_string: "const z = 3;",
          new_string: "const z = 4;",
        });
      },
      (err: Error) => err instanceof EditError && err.message.includes("old_string not found"),
    );
  });

  it("chains multiple edits via applyEditsToContent on CRLF files", () => {
    const crlfFile = "line 1\r\nline 2\r\nline 3";
    const edits = [
      { old_string: "line 1", new_string: "first line" },
      { old_string: "line 2\nline 3", new_string: "second line\nthird line" },
    ];

    const result = applyEditsToContent(crlfFile, edits);
    assert.strictEqual(result.totalReplacements, 2);
    assert.strictEqual(result.content, "first line\r\nsecond line\r\nthird line");
  });
});
