import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  deletePreviousGrapheme,
  deleteNextGrapheme,
  getGraphemeSegments,
  moveCursorLeftGrapheme,
  moveCursorRightGrapheme,
} from "../../src/ui/utils/unicodeGrapheme.js";

describe("DEF-10: Unicode Grapheme Cluster & Surrogate-Safe Editor Operations", () => {
  it("segments string containing surrogate pairs and emojis atomically", () => {
    const text = "Hello 🚀 World 🎉";
    const segments = getGraphemeSegments(text);
    const segStrings = segments.map((s) => s.segment);

    assert.ok(segStrings.includes("🚀"), "Treats rocket emoji as a single grapheme segment");
    assert.ok(segStrings.includes("🎉"), "Treats party emoji as a single grapheme segment");
  });

  it("deletes previous grapheme without corrupting surrogate pairs upon backspace", () => {
    // "🚀" is 2 UTF-16 code units (\uD83D\uDE80)
    const text = "Hello 🚀 World";
    // Cursor right after "🚀" is index 8 (Hello = 5, space = 6, 🚀 = 7, 8)
    const cursor = 8;
    const { value, cursor: newCursor } = deletePreviousGrapheme(text, cursor);

    assert.strictEqual(value, "Hello  World");
    assert.strictEqual(newCursor, 6);
    // Verify no lone surrogates remain
    assert.strictEqual(/[\uD800-\uDFFF]/.test(value), false);
  });

  it("deletes next grapheme atomically upon delete key", () => {
    const text = "Hello 🚀 World";
    const cursor = 6; // right before "🚀"
    const { value, cursor: newCursor } = deleteNextGrapheme(text, cursor);

    assert.strictEqual(value, "Hello  World");
    assert.strictEqual(newCursor, 6);
    assert.strictEqual(/[\uD800-\uDFFF]/.test(value), false);
  });

  it("moves cursor left and right across grapheme clusters safely", () => {
    const text = "A🚀B";
    // "A" is index 0..1, "🚀" is index 1..3, "B" is index 3..4
    assert.strictEqual(moveCursorLeftGrapheme(text, 3), 1);
    assert.strictEqual(moveCursorLeftGrapheme(text, 1), 0);

    assert.strictEqual(moveCursorRightGrapheme(text, 0), 1);
    assert.strictEqual(moveCursorRightGrapheme(text, 1), 3);
    assert.strictEqual(moveCursorRightGrapheme(text, 3), 4);
  });

  it("handles empty strings and edge boundaries gracefully", () => {
    assert.deepEqual(deletePreviousGrapheme("", 0), { value: "", cursor: 0 });
    assert.deepEqual(deleteNextGrapheme("", 0), { value: "", cursor: 0 });
    assert.strictEqual(moveCursorLeftGrapheme("", 0), 0);
    assert.strictEqual(moveCursorRightGrapheme("", 0), 0);
  });
});
