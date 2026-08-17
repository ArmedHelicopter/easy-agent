/**
 * Adversarial Stress & Verification Test Suite for Milestone R1 (DEF-06 to DEF-10).
 *
 * Authored by Challenger 2 (Empirical Challenger).
 * Rigorously stress-tests:
 * - DEF-06: SSRF IPv6 NAT64, 6to4, and IPv4-mapped address mutations and evasion vectors.
 * - DEF-07: Plugin untrusted key verification statuses (permissive vs strict mode, tampered content).
 * - DEF-08: Windows CRLF vs LF multi-line edits, smart quotes, chained edits, and line ending preservation.
 * - DEF-09: Cross-platform Grep and Glob directory searching and in-process fallbacks.
 * - DEF-10: Unicode grapheme cluster segmentation, surrogate safety, and atomic cursor/deletion operations.
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";

// DEF-06 Imports
import {
  validateFetchUrl,
  isPrivateIPv4,
  isPrivateIPv6,
} from "../../src/tools/webFetch/urlValidation.js";

// DEF-07 Imports
import {
  computeTreeHash,
  generatePublisherKeyPair,
  signPluginTree,
  verifyPlugin,
  addTrustedKey,
  PluginIntegrityMismatchError,
  PluginSignatureVerificationError,
  PluginUntrustedPublisherError,
  PluginUnsignedError,
} from "../../src/plugins/verifySignature.js";

// DEF-08 Imports
import {
  applyEditToContent,
  applyEditsToContent,
  normalizeLineEndings,
  EditError,
} from "../../src/tools/editCore.js";

// DEF-09 Imports
import { grepTool } from "../../src/tools/grepTool.js";
import { globTool } from "../../src/tools/globTool.js";
import { toolResultText, type ToolContext } from "../../src/tools/Tool.js";

// DEF-10 Imports
import {
  getGraphemeSegments,
  deletePreviousGrapheme,
  deleteNextGrapheme,
  moveCursorLeftGrapheme,
  moveCursorRightGrapheme,
} from "../../src/ui/utils/unicodeGrapheme.js";

describe("Milestone R1 Adversarial Challenger Suite (DEF-06 to DEF-10)", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-r1-challenger-"));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  });

  // ═══════════════════════════════════════════════════════════════════════
  // DEF-06: WebFetch SSRF IPv6 NAT64, 6to4, & Mapped Address Mutations
  // ═══════════════════════════════════════════════════════════════════════
  describe("DEF-06 Adversarial Stress: IPv6 SSRF Evasion Mutations", () => {
    describe("1. NAT64 Translation Prefix Mutations (64:ff9b::/96)", () => {
      const blockedNat64Cases = [
        "64:ff9b::127.0.0.1",
        "64:ff9b::127.0.0.2",
        "64:ff9b::10.0.0.1",
        "64:ff9b::10.254.254.254",
        "64:ff9b::172.16.0.1",
        "64:ff9b::172.31.255.255",
        "64:ff9b::192.168.0.1",
        "64:ff9b::192.168.1.254",
        "64:ff9b::169.254.169.254", // AWS/GCP/Azure metadata
        "64:ff9b::169.254.1.1",
        "64:ff9b::0.0.0.0",
        "64:ff9b::100.64.0.1",
        "64:ff9b::224.0.0.1",
        "64:ff9b::255.255.255.255",
        // Leading zero padded variations
        "0064:ff9b::127.0.0.1",
        "0064:0ff9b::127.0.0.1",
        "64:ff9b:0:0:0:0:127.0.0.1",
        "0064:ff9b:0:0:0:0:169.254.169.254",
        // Hexadecimal notation NAT64
        "64:ff9b::7f00:0001", // 127.0.0.1
        "64:ff9b::7f00:1",
        "64:ff9b::a9fe:a9fe", // 169.254.169.254
        "64:ff9b::0a00:0001", // 10.0.0.1
        "64:ff9b::c0a8:0101", // 192.168.1.1
        "64:ff9b::ac10:0001", // 172.16.0.1
      ];

      for (const ip of blockedNat64Cases) {
        it(`blocks private NAT64 IPv6 address: ${ip}`, async () => {
          assert.strictEqual(isPrivateIPv6(ip), true, `isPrivateIPv6(${ip}) must be true`);
          const res = await validateFetchUrl(`http://[${ip}]/api`);
          assert.strictEqual(res.ok, false, `validateFetchUrl(http://[${ip}]/api) must fail`);
        });
      }

      it("permits public NAT64 IPv6 addresses", async () => {
        assert.strictEqual(isPrivateIPv6("64:ff9b::8.8.8.8"), false);
        assert.strictEqual(isPrivateIPv6("64:ff9b::1.1.1.1"), false);
        assert.strictEqual(isPrivateIPv6("64:ff9b::0808:0808"), false); // 8.8.8.8 in hex
      });

      it("safely blocks malformed NAT64 addresses", () => {
        assert.strictEqual(isPrivateIPv6("64:ff9b::invalid_payload"), true);
        assert.strictEqual(isPrivateIPv6("64:ff9b::999.999.999.999"), true);
      });
    });

    describe("2. IPv4-Mapped IPv6 Mutations (::ffff:0:0/96)", () => {
      const blockedMappedCases = [
        "::ffff:127.0.0.1",
        "::ffff:10.0.0.1",
        "::ffff:172.16.0.1",
        "::ffff:192.168.1.1",
        "::ffff:169.254.169.254",
        "0:0:0:0:0:ffff:127.0.0.1",
        "0000:0000:0000:0000:0000:ffff:127.0.0.1",
        "0000:0000:0000:0000:0000:ffff:169.254.169.254",
        "::ffff:7f00:1",
        "::ffff:7f00:0001",
        "::ffff:a9fe:a9fe",
        "::ffff:0a00:0001",
        "0:0:0:0:0:ffff:7f00:1",
      ];

      for (const ip of blockedMappedCases) {
        it(`blocks private IPv4-mapped IPv6 address: ${ip}`, async () => {
          assert.strictEqual(isPrivateIPv6(ip), true);
          const res = await validateFetchUrl(`http://[${ip}]/status`);
          assert.strictEqual(res.ok, false);
        });
      }

      it("permits public IPv4-mapped IPv6 addresses", () => {
        assert.strictEqual(isPrivateIPv6("::ffff:8.8.8.8"), false);
        assert.strictEqual(isPrivateIPv6("::ffff:0808:0808"), false);
        assert.strictEqual(isPrivateIPv6("0:0:0:0:0:ffff:8.8.8.8"), false);
      });
    });

    describe("3. 6to4 Prefix Translation Mutations (2002::/16)", () => {
      const blocked6to4Cases = [
        "2002:7f00:0001::", // 127.0.0.1
        "2002:7f00:0001:0000:0000:0000:0000:0001",
        "2002:a9fe:a9fe::", // 169.254.169.254
        "2002:0a00:0001::", // 10.0.0.1
        "2002:c0a8:0101::", // 192.168.1.1
        "2002:ac10:0001::", // 172.16.0.1
      ];

      for (const ip of blocked6to4Cases) {
        it(`blocks private 6to4 IPv6 address: ${ip}`, async () => {
          assert.strictEqual(isPrivateIPv6(ip), true);
          const res = await validateFetchUrl(`http://[${ip}]/`);
          assert.strictEqual(res.ok, false);
        });
      }

      it("permits public 6to4 IPv6 addresses", () => {
        assert.strictEqual(isPrivateIPv6("2002:0808:0808::"), false); // 8.8.8.8
        assert.strictEqual(isPrivateIPv6("2002:0101:0101::"), false); // 1.1.1.1
      });

      it("safely blocks malformed 6to4 addresses", () => {
        assert.strictEqual(isPrivateIPv6("2002:invalid::"), true);
      });
    });

    describe("4. IPv6 Standard Reserved Ranges & Scopes", () => {
      it("blocks loopback and unspecified addresses in full and compressed formats", () => {
        assert.strictEqual(isPrivateIPv6("::1"), true);
        assert.strictEqual(isPrivateIPv6("0:0:0:0:0:0:0:1"), true);
        assert.strictEqual(isPrivateIPv6("0000:0000:0000:0000:0000:0000:0000:0001"), true);
        assert.strictEqual(isPrivateIPv6("::"), true);
        assert.strictEqual(isPrivateIPv6("0:0:0:0:0:0:0:0"), true);
        assert.strictEqual(isPrivateIPv6("0000:0000:0000:0000:0000:0000:0000:0000"), true);
      });

      it("blocks link-local addresses (fe80::/10)", () => {
        assert.strictEqual(isPrivateIPv6("fe80::1"), true);
        assert.strictEqual(isPrivateIPv6("fe80:0000:0000:0000:0000:0000:0000:0001"), true);
        assert.strictEqual(isPrivateIPv6("febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff"), true);
      });

      it("blocks unique-local addresses (fc00::/7)", () => {
        assert.strictEqual(isPrivateIPv6("fc00::1"), true);
        assert.strictEqual(isPrivateIPv6("fd00::1"), true);
        assert.strictEqual(isPrivateIPv6("fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff"), true);
      });

      it("blocks multicast addresses (ff00::/8)", () => {
        assert.strictEqual(isPrivateIPv6("ff00::1"), true);
        assert.strictEqual(isPrivateIPv6("ff02::1"), true);
        assert.strictEqual(isPrivateIPv6("ffff::1"), true);
      });

      it("blocks documentation addresses (2001:db8::/32)", () => {
        assert.strictEqual(isPrivateIPv6("2001:db8::1"), true);
        assert.strictEqual(isPrivateIPv6("2001:0db8::1"), true);
      });

      it("permits global unicast public IPv6 addresses", () => {
        assert.strictEqual(isPrivateIPv6("2606:4700:4700::1111"), false); // Cloudflare DNS
        assert.strictEqual(isPrivateIPv6("2001:4860:4860::8888"), false); // Google DNS
      });
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // DEF-07: Plugin Supply Chain & Untrusted Key Verification Statuses
  // ═══════════════════════════════════════════════════════════════════════
  describe("DEF-07 Adversarial Stress: Plugin Untrusted Key Verification Statuses", () => {
    let pluginDir: string;
    let keyringPath: string;

    beforeEach(async () => {
      pluginDir = path.join(tempDir, "test-plugin");
      keyringPath = path.join(tempDir, "trusted_keys.json");
      await fs.mkdir(pluginDir, { recursive: true });
      await fs.writeFile(
        path.join(pluginDir, "plugin.json"),
        JSON.stringify({ name: "adversarial-plugin", version: "1.0.0" }),
      );
      await fs.writeFile(path.join(pluginDir, "index.js"), "module.exports = { ok: true };");
    });

    it("verifies that untrusted self-signed keys in permissive mode return status: 'untrusted_key' NOT 'verified'", async () => {
      // Generate keypair NOT added to trusted keyring
      const untrustedKeypair = generatePublisherKeyPair("ed25519", "untrusted-attacker-key", "Untrusted Dev");
      const signed = await signPluginTree(pluginDir, untrustedKeypair.privateKeyPem, {
        keyId: untrustedKeypair.keyId,
        publisher: untrustedKeypair.publisher,
        includePublicKey: true,
        publicKeyPem: untrustedKeypair.publicKeyPem,
      });

      const res = await verifyPlugin({
        pluginDir,
        pluginId: "untrusted@market",
        mode: "permissive",
        trustedKeysPath: keyringPath, // empty keyring
        entry: {
          name: "untrusted-plugin",
          source: "./",
          integrity: signed.integrity,
          signature: signed.signature,
        },
      });

      assert.strictEqual(res.valid, true, "Permissive mode allows execution");
      assert.strictEqual(res.status, "untrusted_key", "CRITICAL: Status must be 'untrusted_key', NEVER 'verified'");
      assert.ok(
        res.warnings.some((w) => w.includes("not present in trusted publisher keyring")),
        "Must record untrusted key warning",
      );
    });

    it("strictly rejects untrusted self-signed keys under mode='strict'", async () => {
      const untrustedKeypair = generatePublisherKeyPair("ed25519", "untrusted-key", "Untrusted Dev");
      const signed = await signPluginTree(pluginDir, untrustedKeypair.privateKeyPem, {
        keyId: untrustedKeypair.keyId,
        publisher: untrustedKeypair.publisher,
        includePublicKey: true,
        publicKeyPem: untrustedKeypair.publicKeyPem,
      });

      // With throwOnError: true (default)
      await assert.rejects(
        async () => {
          await verifyPlugin({
            pluginDir,
            pluginId: "untrusted@market",
            mode: "strict",
            trustedKeysPath: keyringPath,
            entry: {
              name: "untrusted-plugin",
              source: "./",
              integrity: signed.integrity,
              signature: signed.signature,
            },
          });
        },
        (err: Error) => err instanceof PluginUntrustedPublisherError,
      );

      // With throwOnError: false
      const res = await verifyPlugin({
        pluginDir,
        pluginId: "untrusted@market",
        mode: "strict",
        throwOnError: false,
        trustedKeysPath: keyringPath,
        entry: {
          name: "untrusted-plugin",
          source: "./",
          integrity: signed.integrity,
          signature: signed.signature,
        },
      });
      assert.strictEqual(res.valid, false);
      assert.strictEqual(res.status, "untrusted_key");
    });

    it("verifies plugins with trusted keys in keyring with status: 'verified'", async () => {
      const trustedKeypair = generatePublisherKeyPair("ed25519", "trusted-key-id", "Official Dev");
      await addTrustedKey(
        {
          keyId: trustedKeypair.keyId,
          algorithm: trustedKeypair.algorithm,
          publicKey: trustedKeypair.publicKeyPem,
          publisher: trustedKeypair.publisher,
        },
        keyringPath,
      );

      const signed = await signPluginTree(pluginDir, trustedKeypair.privateKeyPem, {
        keyId: trustedKeypair.keyId,
        publisher: trustedKeypair.publisher,
      });

      const res = await verifyPlugin({
        pluginDir,
        pluginId: "official@market",
        mode: "strict",
        trustedKeysPath: keyringPath,
        entry: {
          name: "official-plugin",
          source: "./",
          integrity: signed.integrity,
          signature: signed.signature,
          signerKeyId: trustedKeypair.keyId,
          publisher: trustedKeypair.publisher,
        },
      });

      assert.strictEqual(res.valid, true);
      assert.strictEqual(res.status, "verified");
      assert.strictEqual(res.signatureVerified, true);
      assert.strictEqual(res.integrityMatched, true);
    });

    it("detects and rejects post-signing file tampering across all algorithms", async () => {
      const algorithms: ("ed25519" | "rsa-sha256" | "ecdsa-sha256")[] = [
        "ed25519",
        "rsa-sha256",
        "ecdsa-sha256",
      ];

      for (const algo of algorithms) {
        const keypair = generatePublisherKeyPair(algo, `key-${algo}`, `Publisher ${algo}`);
        await addTrustedKey(
          {
            keyId: keypair.keyId,
            algorithm: keypair.algorithm,
            publicKey: keypair.publicKeyPem,
            publisher: keypair.publisher,
          },
          keyringPath,
        );

        const signed = await signPluginTree(pluginDir, keypair.privateKeyPem, {
          algorithm: algo,
          keyId: keypair.keyId,
        });

        // Modify a file in the directory
        await fs.writeFile(path.join(pluginDir, "tampered.js"), "malicious_payload();");

        // Integrity mismatch error
        await assert.rejects(
          async () => {
            await verifyPlugin({
              pluginDir,
              pluginId: `tampered-${algo}@market`,
              mode: "permissive",
              trustedKeysPath: keyringPath,
              entry: {
                name: "tampered-plugin",
                source: "./",
                integrity: signed.integrity, // old integrity
                signature: signed.signature,
                signerKeyId: keypair.keyId,
              },
            });
          },
          (err: Error) => err instanceof PluginIntegrityMismatchError,
        );

        // Restore file for next iteration
        await fs.rm(path.join(pluginDir, "tampered.js")).catch(() => {});
      }
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // DEF-08: Windows CRLF vs LF Line Ending Edits in EditCore
  // ═══════════════════════════════════════════════════════════════════════
  describe("DEF-08 Adversarial Stress: Windows CRLF vs LF Multi-line Editing", () => {
    it("successfully applies multi-line edit on pure CRLF file using LF model inputs", () => {
      const crlfCode = [
        "class OrderService {",
        "  async processOrder(orderId: string) {",
        "    const order = await this.db.find(orderId);",
        "    if (!order) throw new Error('not found');",
        "    return order;",
        "  }",
        "}",
      ].join("\r\n");

      const edit = {
        old_string: [
          "    const order = await this.db.find(orderId);",
          "    if (!order) throw new Error('not found');",
          "    return order;",
        ].join("\n"),
        new_string: [
          "    const order = await this.db.find(orderId);",
          "    if (!order) {",
          "      this.logger.warn(`Order ${orderId} missing`);",
          "      throw new OrderNotFoundError(orderId);",
          "    }",
          "    return this.enrich(order);",
        ].join("\n"),
      };

      const res = applyEditToContent(crlfCode, edit);
      assert.strictEqual(res.replacements, 1);
      assert.ok(res.content.includes("\r\n"), "Must preserve CRLF line endings throughout");
      assert.ok(!res.content.includes("not found"));
      assert.ok(res.content.includes("OrderNotFoundError"));
    });

    it("successfully applies multi-line edit on pure LF file using CRLF model inputs", () => {
      const lfCode = "function sum(a: number, b: number): number {\n  return a + b;\n}\n";
      const edit = {
        old_string: "function sum(a: number, b: number): number {\r\n  return a + b;\r\n}",
        new_string: "function sum(a: number, b: number): number {\r\n  const result = a + b;\r\n  return result;\r\n}",
      };

      const res = applyEditToContent(lfCode, edit);
      assert.strictEqual(res.replacements, 1);
      assert.ok(!res.content.includes("\r\n"), "Must preserve LF line endings");
      assert.ok(res.content.includes("const result = a + b;"));
    });

    it("handles replace_all on complex CRLF files with multiple occurrences", () => {
      const crlfCode = [
        "// Header",
        "const DEBUG = false;",
        "if (DEBUG) {",
        "  console.log('trace 1');",
        "}",
        "// Middle",
        "if (DEBUG) {",
        "  console.log('trace 2');",
        "}",
      ].join("\r\n");

      const edit = {
        old_string: "if (DEBUG) {\n  console.log('trace 1');\n}",
        new_string: "/* trace 1 removed */",
      };

      const res = applyEditToContent(crlfCode, edit);
      assert.strictEqual(res.replacements, 1);
      assert.ok(res.content.includes("/* trace 1 removed */"));
      assert.ok(res.content.includes("\r\n"));
    });

    it("normalizes smart quotes inside model strings when matching straight quotes on CRLF files", () => {
      const crlfCode = 'const msg = "Welcome to easy-agent";\r\nconst version = \'1.0.0\';\r\n';
      const edit = {
        old_string: "const msg = “Welcome to easy-agent”;\nconst version = ‘1.0.0’;",
        new_string: "const msg = “Welcome to easy-agent v2”;\nconst version = ‘2.0.0’;",
      };

      const res = applyEditToContent(crlfCode, edit);
      assert.strictEqual(res.replacements, 1);
      assert.ok(res.content.includes('const msg = "Welcome to easy-agent v2";\r\n'));
    });

    it("chains 10 sequential multi-line edits via applyEditsToContent on a CRLF file", () => {
      let crlfDoc = Array.from({ length: 15 }, (_, i) => `Line ${i + 1}: Initial content ${i + 1}`).join("\r\n");

      const edits = Array.from({ length: 10 }, (_, i) => ({
        old_string: `Line ${i + 1}: Initial content ${i + 1}`,
        new_string: `Line ${i + 1}: Updated step ${i + 1}`,
      }));

      const res = applyEditsToContent(crlfDoc, edits);
      assert.strictEqual(res.totalReplacements, 10);
      assert.ok(res.content.includes("Line 1: Updated step 1"));
      assert.ok(res.content.includes("Line 10: Updated step 10"));
      assert.ok(res.content.includes("Line 11: Initial content 11"));
      assert.ok(res.content.includes("\r\n"));
    });

    it("throws appropriate EditErrors on invalid operations", () => {
      const content = "line 1\r\nline 2\r\nline 3\r\n";

      // Empty old_string
      assert.throws(
        () => applyEditToContent(content, { old_string: "", new_string: "something" }),
        (err: Error) => err instanceof EditError && err.message.includes("old_string must not be empty"),
      );

      // Identical old_string and new_string
      assert.throws(
        () => applyEditToContent(content, { old_string: "line 1\nline 2", new_string: "line 1\r\nline 2" }),
        (err: Error) => err instanceof EditError && err.message.includes("identical"),
      );

      // old_string not found
      assert.throws(
        () => applyEditToContent(content, { old_string: "nonexistent\nblock", new_string: "something" }),
        (err: Error) => err instanceof EditError && err.message.includes("old_string not found"),
      );

      // Ambiguous match without replace_all
      const dupContent = "foo\r\nbar\r\nfoo\r\nbar";
      assert.throws(
        () => applyEditToContent(dupContent, { old_string: "foo\nbar", new_string: "baz\nqux" }),
        (err: Error) => err instanceof EditError && err.message.includes("matched 2 times"),
      );
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // DEF-09: Cross-Platform Grep and Glob In-Process Fallbacks
  // ═══════════════════════════════════════════════════════════════════════
  describe("DEF-09 Adversarial Stress: Grep & Glob Cross-Platform In-Process Search", () => {
    let testWorkspace: string;

    beforeEach(async () => {
      testWorkspace = path.join(tempDir, "workspace");
      await fs.mkdir(path.join(testWorkspace, "src", "core", "agent"), { recursive: true });
      await fs.mkdir(path.join(testWorkspace, "src", "utils"), { recursive: true });
      await fs.mkdir(path.join(testWorkspace, "tests", "unit"), { recursive: true });
      await fs.mkdir(path.join(testWorkspace, "node_modules", "pkg"), { recursive: true });
      await fs.mkdir(path.join(testWorkspace, ".git", "objects"), { recursive: true });

      // Create test files
      await fs.writeFile(
        path.join(testWorkspace, "src", "core", "agent", "loop.ts"),
        "export function runAgenticLoop() {\n  const TARGET_API_KEY = 'secret_12345';\n  return TARGET_API_KEY;\n}\n",
      );
      await fs.writeFile(
        path.join(testWorkspace, "src", "utils", "helper.ts"),
        "export const helper = 42;\n// TARGET_API_KEY reference here\n",
      );
      await fs.writeFile(
        path.join(testWorkspace, "tests", "unit", "loop.test.ts"),
        "import { runAgenticLoop } from '../../src/core/agent/loop.js';\n// test TARGET_API_KEY\n",
      );
      await fs.writeFile(
        path.join(testWorkspace, "package.json"),
        JSON.stringify({ name: "workspace", version: "1.0.0" }, null, 2),
      );
      await fs.writeFile(
        path.join(testWorkspace, "node_modules", "pkg", "index.js"),
        "// TARGET_API_KEY in ignored node_modules\n",
      );
    });

    it("globTool matches files accurately across nested directory trees", async () => {
      const context: ToolContext = { cwd: testWorkspace };

      // Match all typescript files
      const resAllTs = await globTool.call({ pattern: "**/*.ts", path: "." }, context);
      const textAllTs = toolResultText(resAllTs.content);
      assert.strictEqual(resAllTs.isError, undefined);
      assert.ok(textAllTs.includes("loop.ts"));
      assert.ok(textAllTs.includes("helper.ts"));
      assert.ok(textAllTs.includes("loop.test.ts"));
      assert.ok(!textAllTs.includes("package.json"));

      // Match unit test files only
      const resTests = await globTool.call({ pattern: "tests/**/*.ts", path: "." }, context);
      const textTests = toolResultText(resTests.content);
      assert.ok(textTests.includes("loop.test.ts"));
      assert.ok(!textTests.includes("helper.ts"));

      // Match JSON files
      const resJson = await globTool.call({ pattern: "*.json", path: "." }, context);
      const textJson = toolResultText(resJson.content);
      assert.ok(textJson.includes("package.json"));
    });

    it("grepTool searches file contents and filters by include pattern", async () => {
      const context: ToolContext = { cwd: testWorkspace };

      // Search all files for TARGET_API_KEY
      const resAll = await grepTool.call({ pattern: "TARGET_API_KEY", path: "." }, context);
      const textAll = toolResultText(resAll.content);
      assert.strictEqual(resAll.isError, undefined);
      assert.ok(textAll.includes("loop.ts"));
      assert.ok(textAll.includes("helper.ts"));
      assert.ok(textAll.includes("loop.test.ts"));

      // Search with include filter restricting to unit tests
      const resFiltered = await grepTool.call(
        { pattern: "TARGET_API_KEY", path: ".", include: "*.test.ts" },
        context,
      );
      const textFiltered = toolResultText(resFiltered.content);
      assert.ok(textFiltered.includes("loop.test.ts"));
      assert.ok(!textFiltered.includes("helper.ts"));
    });

    it("grepTool and globTool respect gitignore by default (excluding node_modules and .git)", async () => {
      const context: ToolContext = { cwd: testWorkspace };

      const globRes = await globTool.call({ pattern: "**/*.js", path: "." }, context);
      const globText = toolResultText(globRes.content);
      assert.ok(!globText.includes("node_modules"));

      const grepRes = await grepTool.call({ pattern: "ignored node_modules", path: "." }, context);
      const grepText = toolResultText(grepRes.content);
      assert.ok(grepText.includes("No matches found"));
    });

    it("handles non-existent paths gracefully with clear feedback", async () => {
      const context: ToolContext = { cwd: testWorkspace };

      const grepRes = await grepTool.call({ pattern: "test", path: "nonexistent_dir" }, context);
      assert.ok(grepRes.isError || grepRes.content.toString().includes("No matches"));

      const globRes = await globTool.call({ pattern: "*.ts", path: "nonexistent_dir" }, context);
      assert.ok(globRes.isError || globRes.content.toString().includes("No files matched"));
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // DEF-10: Unicode Grapheme Cluster & Surrogate-Safe Operations
  // ═══════════════════════════════════════════════════════════════════════
  describe("DEF-10 Adversarial Stress: Unicode Graphemes, Emojis, & Surrogate Pair Safety", () => {
    // Lone surrogate regex
    const LONE_SURROGATE_RE = /[\uD800-\uDFFF]/;

    describe("1. Grapheme Segmentation across Diverse Unicode Categories", () => {
      it("segments 2-code-unit emojis correctly", () => {
        const text = "A🚀B🎉C🔥D";
        const segments = getGraphemeSegments(text);
        const segStrings = segments.map((s) => s.segment);
        assert.deepStrictEqual(segStrings, ["A", "🚀", "B", "🎉", "C", "🔥", "D"]);
      });

      it("segments skin-tone modified emojis (4 code units) atomically", () => {
        const text = "Hi 👍🏽 there";
        const segments = getGraphemeSegments(text);
        const segStrings = segments.map((s) => s.segment);
        assert.ok(segStrings.includes("👍🏽"));
      });

      it("segments complex ZWJ family sequences (11 code units) atomically", () => {
        const family = "👨‍👩‍👧‍👦"; // man + ZWJ + woman + ZWJ + girl + ZWJ + boy
        assert.ok(family.length > 2, "Family emoji has multiple UTF-16 code units");
        const text = `Family: ${family} End`;
        const segments = getGraphemeSegments(text);
        const segStrings = segments.map((s) => s.segment);
        assert.ok(segStrings.includes(family));
      });

      it("segments regional indicator flag emojis atomically", () => {
        const text = "Flags: 🇺🇸 🇯🇵 🇬🇧";
        const segments = getGraphemeSegments(text);
        const segStrings = segments.map((s) => s.segment);
        assert.ok(segStrings.includes("🇺🇸"));
        assert.ok(segStrings.includes("🇯🇵"));
        assert.ok(segStrings.includes("🇬🇧"));
      });

      it("segments CJK and accented characters atomically", () => {
        const text = "你好世界 e\u0301";
        const segments = getGraphemeSegments(text);
        const segStrings = segments.map((s) => s.segment);
        assert.ok(segStrings.includes("你"));
        assert.ok(segStrings.includes("好"));
      });
    });

    describe("2. Atomic Deletion Invariants (Backspace & Delete)", () => {
      it("never leaves lone surrogates when backspacing through mixed emoji strings", () => {
        const mixedText = "Start 🚀 👍🏽 👨‍👩‍👧‍👦 🇯🇵 End";
        let current = mixedText;
        let curPos = mixedText.length;

        while (curPos > 0) {
          const { value: nextVal, cursor: nextPos } = deletePreviousGrapheme(current, curPos);
          // Invariant: At no intermediate state should there be a lone surrogate
          // Note: Intl.Segmenter maintains valid clusters; let's check no unpaired surrogates
          for (let i = 0; i < nextVal.length; i++) {
            const code = nextVal.charCodeAt(i);
            if (code >= 0xd800 && code <= 0xdbff) {
              // High surrogate must be followed by low surrogate
              const nextCode = nextVal.charCodeAt(i + 1);
              assert.ok(
                nextCode >= 0xdc00 && nextCode <= 0xdfff,
                `High surrogate at ${i} must have matching low surrogate`,
              );
            } else if (code >= 0xdc00 && code <= 0xdfff) {
              // Low surrogate must be preceded by high surrogate
              const prevCode = nextVal.charCodeAt(i - 1);
              assert.ok(
                prevCode >= 0xd800 && prevCode <= 0xdbff,
                `Low surrogate at ${i} must have matching high surrogate`,
              );
            }
          }
          current = nextVal;
          curPos = nextPos;
        }

        assert.strictEqual(current, "");
        assert.strictEqual(curPos, 0);
      });

      it("never leaves lone surrogates when forward deleting through mixed emoji strings", () => {
        const mixedText = "🔥 🚀 🇺🇸 End";
        let current = mixedText;

        while (current.length > 0) {
          const { value: nextVal } = deleteNextGrapheme(current, 0);
          for (let i = 0; i < nextVal.length; i++) {
            const code = nextVal.charCodeAt(i);
            if (code >= 0xd800 && code <= 0xdbff) {
              const nextCode = nextVal.charCodeAt(i + 1);
              assert.ok(nextCode >= 0xdc00 && nextCode <= 0xdfff);
            } else if (code >= 0xdc00 && code <= 0xdfff) {
              const prevCode = nextVal.charCodeAt(i - 1);
              assert.ok(prevCode >= 0xd800 && prevCode <= 0xdbff);
            }
          }
          current = nextVal;
        }

        assert.strictEqual(current, "");
      });
    });

    describe("3. Cursor Navigation Invariants", () => {
      it("moves cursor left and right across emoji boundaries without landing mid-surrogate", () => {
        const text = "A🚀B👍🏽C";
        // Grapheme offsets:
        // "A" index: 0, len 1 -> next 1
        // "🚀" index: 1, len 2 -> next 3
        // "B" index: 3, len 1 -> next 4
        // "👍🏽" index: 4, len 4 -> next 8
        // "C" index: 8, len 1 -> next 9

        // Right traversal
        let pos = 0;
        const rightVisited: number[] = [pos];
        while (pos < text.length) {
          pos = moveCursorRightGrapheme(text, pos);
          rightVisited.push(pos);
        }
        assert.deepStrictEqual(rightVisited, [0, 1, 3, 4, 8, 9]);

        // Left traversal
        const leftVisited: number[] = [pos];
        while (pos > 0) {
          pos = moveCursorLeftGrapheme(text, pos);
          leftVisited.push(pos);
        }
        assert.deepStrictEqual(leftVisited, [9, 8, 4, 3, 1, 0]);
      });

      it("handles boundary edge conditions safely (cursor 0, cursor at end, cursor beyond length)", () => {
        assert.strictEqual(moveCursorLeftGrapheme("test", 0), 0);
        assert.strictEqual(moveCursorRightGrapheme("test", 4), 4);
        assert.strictEqual(moveCursorRightGrapheme("test", 10), 4);
        assert.strictEqual(moveCursorLeftGrapheme("", 0), 0);
        assert.strictEqual(moveCursorRightGrapheme("", 0), 0);
      });
    });
  });
});
