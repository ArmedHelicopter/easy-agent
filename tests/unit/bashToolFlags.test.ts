import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isReadOnlyCommand } from "../../src/tools/bashParser.js";

describe("M9-C Security Hardening: AST Execution Flag Rejection", () => {
  describe("Git Execution & Dangerous Flags", () => {
    it("rejects git -c configuration overrides", () => {
      assert.equal(isReadOnlyCommand("git -c core.pager=evil status"), false);
      assert.equal(isReadOnlyCommand("git -c diff.external=evil diff"), false);
      assert.equal(isReadOnlyCommand("git -c alias.st='!evil' st"), false);
      assert.equal(isReadOnlyCommand("git -ccore.pager=evil log"), false);
      assert.equal(isReadOnlyCommand("git status -c core.pager=evil"), false);
    });

    it("rejects git --config-env overrides", () => {
      assert.equal(isReadOnlyCommand("git --config-env=PAGER=EVIL status"), false);
      assert.equal(isReadOnlyCommand("git --config-env PAGER=EVIL log"), false);
    });

    it("rejects git --exec-path overrides", () => {
      assert.equal(isReadOnlyCommand("git --exec-path=/tmp/evil status"), false);
      assert.equal(isReadOnlyCommand("git --exec-path /tmp/evil log"), false);
      assert.equal(isReadOnlyCommand("git diff --exec-path=/tmp/evil"), false);
    });

    it("rejects git pagination & hook flags (-p, --paginate, --upload-pack, --receive-pack)", () => {
      assert.equal(isReadOnlyCommand("git -p status"), false);
      assert.equal(isReadOnlyCommand("git --paginate diff"), false);
      assert.equal(isReadOnlyCommand("git --upload-pack=evil status"), false);
      assert.equal(isReadOnlyCommand("git --receive-pack=evil log"), false);
    });

    it("allows safe git status/log/diff/show with safe global flags", () => {
      assert.equal(isReadOnlyCommand("git status"), true);
      assert.equal(isReadOnlyCommand("git status -s"), true);
      assert.equal(isReadOnlyCommand("git diff HEAD~1"), true);
      assert.equal(isReadOnlyCommand("git log -n 5"), true);
      assert.equal(isReadOnlyCommand("git show HEAD"), true);
      assert.equal(isReadOnlyCommand("git -C /tmp status"), true);
      assert.equal(isReadOnlyCommand("git --no-pager diff"), true);
    });
  });

  describe("Ripgrep (rg) Execution Flags", () => {
    it("rejects rg --pre and --pre-glob preprocessor flags", () => {
      assert.equal(isReadOnlyCommand("rg --pre evil search ."), false);
      assert.equal(isReadOnlyCommand("rg --pre=evil search ."), false);
      assert.equal(isReadOnlyCommand("rg --pre-glob='*.gz' --pre 'gzip -d' pattern"), false);
      assert.equal(isReadOnlyCommand("rg --pre-glob '*.gz' pattern"), false);
      assert.equal(isReadOnlyCommand("rg --hostname-bin=/tmp/evil pattern"), false);
      assert.equal(isReadOnlyCommand("rg --hostname-bin /tmp/evil pattern"), false);
    });

    it("allows safe rg search invocations", () => {
      assert.equal(isReadOnlyCommand("rg 'pattern' src/"), true);
      assert.equal(isReadOnlyCommand("rg --line-number 'TODO' ."), true);
      assert.equal(isReadOnlyCommand("rg -i 'hello' file.txt"), true);
      assert.equal(isReadOnlyCommand("rg -g '*.ts' 'function'"), true);
    });
  });

  describe("fd Command Execution Flags", () => {
    it("rejects spaced and unspaced -x / -X execution flags", () => {
      assert.equal(isReadOnlyCommand("fd -x rm"), false);
      assert.equal(isReadOnlyCommand("fd -xrm"), false);
      assert.equal(isReadOnlyCommand("fd -X rm"), false);
      assert.equal(isReadOnlyCommand("fd -Xrm"), false);
      assert.equal(isReadOnlyCommand("fd --exec rm"), false);
      assert.equal(isReadOnlyCommand("fd --exec=rm"), false);
      assert.equal(isReadOnlyCommand("fd --exec-batch rm"), false);
      assert.equal(isReadOnlyCommand("fd --exec-batch=rm"), false);
      assert.equal(isReadOnlyCommand("fd --delete"), false);
    });

    it("allows safe fd search invocations", () => {
      assert.equal(isReadOnlyCommand("fd 'pattern' src/"), true);
      assert.equal(isReadOnlyCommand("fd -e ts"), true);
      assert.equal(isReadOnlyCommand("fd -t f config"), true);
    });
  });

  describe("GNU sed Script & Execution Flags", () => {
    it("rejects sed inline 'e' execution commands and modifiers", () => {
      assert.equal(isReadOnlyCommand("sed 'e evil' file.txt"), false);
      assert.equal(isReadOnlyCommand("sed -e 'e evil' file.txt"), false);
      assert.equal(isReadOnlyCommand("sed 's/a/b/e' file.txt"), false);
      assert.equal(isReadOnlyCommand("sed 's/a/b/ge' file.txt"), false);
      assert.equal(isReadOnlyCommand("sed 's|a|b|e' file.txt"), false);
      assert.equal(isReadOnlyCommand("sed '1,5e whoami' file.txt"), false);
      assert.equal(isReadOnlyCommand("sed '/foo/e evil' file.txt"), false);
      assert.equal(isReadOnlyCommand("sed '; e evil' file.txt"), false);
    });

    it("rejects sed external script file flags (-f, --file)", () => {
      assert.equal(isReadOnlyCommand("sed -f script.sed file.txt"), false);
      assert.equal(isReadOnlyCommand("sed -fscript.sed file.txt"), false);
      assert.equal(isReadOnlyCommand("sed --file=script.sed file.txt"), false);
      assert.equal(isReadOnlyCommand("sed --file script.sed file.txt"), false);
    });

    it("rejects sed in-place edit flags (-i, --in-place)", () => {
      assert.equal(isReadOnlyCommand("sed -i 's/a/b/' file.txt"), false);
      assert.equal(isReadOnlyCommand("sed -i.bak 's/a/b/' file.txt"), false);
      assert.equal(isReadOnlyCommand("sed --in-place 's/a/b/' file.txt"), false);
      assert.equal(isReadOnlyCommand("sed --in-place=.bak 's/a/b/' file.txt"), false);
    });

    it("allows safe sed pattern replacement and printing", () => {
      assert.equal(isReadOnlyCommand("sed 's/a/b/g' file.txt"), true);
      assert.equal(isReadOnlyCommand("sed -e 's/a/b/g' file.txt"), true);
      assert.equal(isReadOnlyCommand("sed 's/apple/banana/g' file.txt"), true);
      assert.equal(isReadOnlyCommand("sed 's/echo/evil/g' file.txt"), true);
      assert.equal(isReadOnlyCommand("sed 's/e/f/g' file.txt"), true);
      assert.equal(isReadOnlyCommand("sed -n '1,10p' file.txt"), true);
      assert.equal(isReadOnlyCommand("sed '/pattern/d' file.txt"), true);
      assert.equal(isReadOnlyCommand("sed 'y/abc/xyz/' file.txt"), true);
    });
  });
});
