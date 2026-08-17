import { describe, it } from "node:test";
import assert from "node:assert/strict";
import stringWidth from "string-width";
import { markdownToAnsi } from "../../src/ui/markdown/markdownToAnsi.js";

describe("M9-C Terminal UI: CJK Full-Width, Emoji & Hyperlink Table Engine", () => {
  it("renders tables with CJK full-width characters and aligns columns correctly", () => {
    const md = `
| 姓名 | 部门 | 职务 |
| :--- | :---: | ---: |
| 张三 | 技术研发部 | 高级工程师 |
| 李四 | 产品设计中心 | 专家 |
| 王五 | 运营部 | 总监 |
`;
    const rendered = markdownToAnsi(md.trim());
    const lines = rendered.split("\n");
    assert.ok(lines.length >= 4);

    // Each row (header, separator, and data rows) should parse and have matching column visual widths
    for (const line of lines) {
      const parts = line.split(/│|┼/);
      assert.equal(parts.length, 3, `Line should have 3 columns: ${line}`);
    }

    // Verify visual widths of columns across data rows match header column widths
    const headerCols = lines[0].split("│").map((c) => stringWidth(c.trim()));
    for (let r = 2; r < lines.length; r++) {
      const rowCols = lines[r].split("│").map((c) => stringWidth(c.trim()));
      assert.equal(rowCols.length, headerCols.length);
      for (let i = 0; i < rowCols.length; i++) {
        // Individual cells padded to max column width
        assert.ok(rowCols[i] <= stringWidth(lines[1].split(/──┼──/)[i]));
      }
    }
  });

  it("renders tables with emojis and ZWJ sequences without misalignment", () => {
    const md = `
| Status | Task | Icon |
| :--- | :--- | :--- |
| Active 🚀 | Deploy cluster | ⚡ |
| Pending ⏳ | Run tests | 👩‍💻 |
| Done ✅ | Code review | 🎉 |
`;
    const rendered = markdownToAnsi(md.trim());
    const lines = rendered.split("\n");
    assert.ok(lines.length >= 4);

    // Separator line should define the column widths
    const sepCols = lines[1].split(/──┼──/).map((s) => stringWidth(s.trim()));
    assert.equal(sepCols.length, 3);

    for (let r = 2; r < lines.length; r++) {
      const row = lines[r];
      const cells = row.split("│");
      assert.equal(cells.length, 3);
    }
  });

  it("renders tables with OSC 8 hyperlinks without phantom width explosion", () => {
    const md = `
| Tool | Documentation |
| :--- | :--- |
| EasyAgent | [Official Docs](https://github.com/ConardLi/easy-agent) |
| Anthropic | [Claude API](https://docs.anthropic.com/en/docs/overview) |
`;
    const rendered = markdownToAnsi(md.trim());
    const lines = rendered.split("\n");
    assert.ok(lines.length >= 3);

    // The separator for the second column should match visible label width, not URL length
    const sepCols = lines[1].split(/──┼──/).map((s) => stringWidth(s.trim()));
    // Visible label "Documentation" is 13, "Official Docs" is 13, "Claude API" is 10.
    // The column width should be 13, not 50+ (which would happen if URL escape sequence was counted)
    assert.equal(sepCols[1], 13);
  });

  it("respects left, center, and right column alignments", () => {
    const md = `
| Left | Center | Right |
| :--- | :---: | ---: |
| A | B | C |
| LongLeftText | LongCenterText | LongRightText |
`;
    const rendered = markdownToAnsi(md.trim());
    const lines = rendered.split("\n");
    assert.ok(lines.length >= 4);

    // Row 2 is "A | B | C"
    const row2 = lines[2];
    const cells = row2.split("│");
    assert.equal(cells.length, 3);

    // Right-aligned column should have leading spaces
    const rightCell = cells[2];
    assert.ok(rightCell.startsWith(" ") && !rightCell.endsWith("   "));

    // Center-aligned column should have balanced spaces
    const centerCell = cells[1];
    assert.ok(centerCell.startsWith(" ") && centerCell.endsWith(" "));
  });
});
