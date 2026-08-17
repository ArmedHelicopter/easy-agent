/**
 * Unit test suite for Cryptographic Plugin Integrity & Signature Verification Engine (M10-B).
 */

import { test, describe, beforeEach, afterEach } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";

import {
  computeTreeHash,
  formatIntegrity,
  normalizeIntegrity,
  isIntegrityFormatValid,
  generatePublisherKeyPair,
  signData,
  signPluginTree,
  verifyCryptoSignature,
  verifyPluginTree,
  loadTrustedKeyring,
  saveTrustedKeyring,
  addTrustedKey,
  removeTrustedKey,
  getTrustedKey,
  verifyPlugin,
  PluginSecurityError,
  PluginIntegrityMismatchError,
  PluginSignatureVerificationError,
  PluginUntrustedPublisherError,
  PluginUnsignedError,
} from "../../src/plugins/verifySignature.js";
import {
  PluginSignatureSchema,
  TrustedKeyEntrySchema,
  TrustedKeyringSchema,
} from "../../src/plugins/schemas.js";

describe("Cryptographic Plugin Signature & Integrity Engine (Unit)", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-plugin-unit-"));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  });

  describe("Deterministic SHA-256 Tree Hashing", () => {
    test("computes identical hashes for identical directory contents regardless of creation order", async () => {
      const dirA = path.join(tempDir, "pluginA");
      const dirB = path.join(tempDir, "pluginB");

      await fs.mkdir(path.join(dirA, "skills"), { recursive: true });
      await fs.mkdir(path.join(dirB, "skills"), { recursive: true });

      // Create files in dirA in order 1, 2, 3
      await fs.writeFile(path.join(dirA, "plugin.json"), JSON.stringify({ name: "test-plugin", version: "1.0.0" }));
      await fs.writeFile(path.join(dirA, "skills", "a.md"), "# Skill A\nInstructions");
      await fs.writeFile(path.join(dirA, "skills", "b.md"), "# Skill B\nInstructions");

      // Create files in dirB in reverse order
      await fs.writeFile(path.join(dirB, "skills", "b.md"), "# Skill B\nInstructions");
      await fs.writeFile(path.join(dirB, "skills", "a.md"), "# Skill A\nInstructions");
      await fs.writeFile(path.join(dirB, "plugin.json"), JSON.stringify({ name: "test-plugin", version: "1.0.0" }));

      const hashA = await computeTreeHash(dirA);
      const hashB = await computeTreeHash(dirB);

      assert.strictEqual(hashA, hashB, "Tree hashes must be deterministic and order-independent");
      assert.strictEqual(hashA.length, 64, "SHA-256 digest must be 64 lowercase hex characters");
      assert.match(hashA, /^[a-f0-9]{64}$/);
    });

    test("modifying single byte in nested file alters tree hash", async () => {
      const pluginDir = path.join(tempDir, "plugin");
      await fs.mkdir(path.join(pluginDir, "sub"), { recursive: true });
      await fs.writeFile(path.join(pluginDir, "sub", "code.js"), "console.log('original');");

      const originalHash = await computeTreeHash(pluginDir);

      await fs.writeFile(path.join(pluginDir, "sub", "code.js"), "console.log('tampered');");
      const tamperedHash = await computeTreeHash(pluginDir);

      assert.notStrictEqual(originalHash, tamperedHash, "Hash must change when file content changes");
    });

    test("adding or deleting a file alters tree hash", async () => {
      const pluginDir = path.join(tempDir, "plugin");
      await fs.mkdir(pluginDir, { recursive: true });
      await fs.writeFile(path.join(pluginDir, "index.js"), "export default 42;");

      const initialHash = await computeTreeHash(pluginDir);

      await fs.writeFile(path.join(pluginDir, "extra.js"), "export const extra = true;");
      const afterAddHash = await computeTreeHash(pluginDir);
      assert.notStrictEqual(initialHash, afterAddHash);

      await fs.rm(path.join(pluginDir, "extra.js"));
      const afterDeleteHash = await computeTreeHash(pluginDir);
      assert.strictEqual(initialHash, afterDeleteHash);
    });

    test("ignores default temp and git files (.git, .DS_Store, Thumbs.db, *~, .tmp)", async () => {
      const pluginDir = path.join(tempDir, "plugin");
      await fs.mkdir(pluginDir, { recursive: true });
      await fs.writeFile(path.join(pluginDir, "plugin.json"), JSON.stringify({ name: "my-plugin" }));

      const cleanHash = await computeTreeHash(pluginDir);

      // Add ignored files
      await fs.mkdir(path.join(pluginDir, ".git"), { recursive: true });
      await fs.writeFile(path.join(pluginDir, ".git", "HEAD"), "ref: refs/heads/main");
      await fs.writeFile(path.join(pluginDir, ".DS_Store"), "junk");
      await fs.writeFile(path.join(pluginDir, "Thumbs.db"), "junk");
      await fs.writeFile(path.join(pluginDir, "test.tmp"), "temp data");
      await fs.writeFile(path.join(pluginDir, "plugin.json~"), "backup");

      const dirtyHash = await computeTreeHash(pluginDir);
      assert.strictEqual(cleanHash, dirtyHash, "Ignored files must not affect tree hash");
    });

    test("formatIntegrity, normalizeIntegrity, and isIntegrityFormatValid work correctly", () => {
      const sampleHex = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
      const sri = formatIntegrity(sampleHex);
      assert.strictEqual(sri, `sha256-${sampleHex}`);

      assert.strictEqual(normalizeIntegrity(sri), sampleHex);
      assert.strictEqual(normalizeIntegrity(`sha256:${sampleHex}`), sampleHex);
      assert.strictEqual(normalizeIntegrity(sampleHex), sampleHex);
      assert.strictEqual(normalizeIntegrity("  SHA256-" + sampleHex.toUpperCase() + "  "), sampleHex);

      assert.strictEqual(isIntegrityFormatValid(sri), true);
      assert.strictEqual(isIntegrityFormatValid(sampleHex), true);
      assert.strictEqual(isIntegrityFormatValid("invalid-hash"), false);
      assert.strictEqual(isIntegrityFormatValid(null), false);
      assert.strictEqual(isIntegrityFormatValid(""), false);
    });
  });

  describe("Multi-Algorithm Cryptographic Signatures", () => {
    test("generates and verifies Ed25519 digital signatures", async () => {
      const keypair = generatePublisherKeyPair("ed25519", "test-key-ed25519", "test-publisher");
      assert.strictEqual(keypair.algorithm, "ed25519");
      assert.strictEqual(keypair.keyId, "test-key-ed25519");
      assert.strictEqual(keypair.publisher, "test-publisher");
      assert.ok(keypair.publicKeyPem.includes("PUBLIC KEY"));
      assert.ok(keypair.privateKeyPem.includes("PRIVATE KEY"));

      const data = "hello world payload";
      const sigBase64 = signData(data, keypair.privateKeyPem, "ed25519");
      assert.ok(sigBase64.length > 0);

      const isValid = verifyCryptoSignature(data, sigBase64, keypair.publicKeyPem, "ed25519");
      assert.strictEqual(isValid, true, "Signature must verify against original data and public key");

      const isInvalidData = verifyCryptoSignature("corrupted data", sigBase64, keypair.publicKeyPem, "ed25519");
      assert.strictEqual(isInvalidData, false, "Signature must fail on tampered data");

      const otherKeypair = generatePublisherKeyPair("ed25519");
      const isInvalidKey = verifyCryptoSignature(data, sigBase64, otherKeypair.publicKeyPem, "ed25519");
      assert.strictEqual(isInvalidKey, false, "Signature must fail with different public key");
    });

    test("generates and verifies RSA-SHA256 digital signatures", async () => {
      const keypair = generatePublisherKeyPair("rsa-sha256", "test-key-rsa", "rsa-publisher");
      assert.strictEqual(keypair.algorithm, "rsa-sha256");

      const data = "sample tree hash payload 12345";
      const sigBase64 = signData(data, keypair.privateKeyPem, "rsa-sha256");

      const isValid = verifyCryptoSignature(data, sigBase64, keypair.publicKeyPem, "rsa-sha256");
      assert.strictEqual(isValid, true, "RSA signature must verify");

      const isInvalid = verifyCryptoSignature("wrong data", sigBase64, keypair.publicKeyPem, "rsa-sha256");
      assert.strictEqual(isInvalid, false);
    });

    test("generates and verifies ECDSA-SHA256 (P-256) digital signatures", async () => {
      const keypair = generatePublisherKeyPair("ecdsa-sha256", "test-key-ecdsa", "ecdsa-publisher");
      assert.strictEqual(keypair.algorithm, "ecdsa-sha256");

      const data = "ecdsa payload verification";
      const sigBase64 = signData(data, keypair.privateKeyPem, "ecdsa-sha256");

      const isValid = verifyCryptoSignature(data, sigBase64, keypair.publicKeyPem, "ecdsa-sha256");
      assert.strictEqual(isValid, true, "ECDSA signature must verify");

      const isInvalid = verifyCryptoSignature("bad data", sigBase64, keypair.publicKeyPem, "ecdsa-sha256");
      assert.strictEqual(isInvalid, false);
    });

    test("signPluginTree and verifyPluginTree helper functions", async () => {
      const pluginDir = path.join(tempDir, "signed-plugin");
      await fs.mkdir(pluginDir, { recursive: true });
      await fs.writeFile(
        path.join(pluginDir, "plugin.json"),
        JSON.stringify({ name: "signed-plugin", version: "1.0.0" }),
      );

      const keypair = generatePublisherKeyPair("ed25519", "pub-key-1", "BioClaw Official");
      const signed = await signPluginTree(pluginDir, keypair.privateKeyPem, {
        keyId: keypair.keyId,
        publisher: keypair.publisher,
        includePublicKey: true,
        publicKeyPem: keypair.publicKeyPem,
      });

      assert.ok(signed.integrity.startsWith("sha256-"));
      assert.strictEqual(signed.signature.keyId, "pub-key-1");
      assert.strictEqual(signed.signature.publisher, "BioClaw Official");
      assert.strictEqual(signed.signature.publicKey, keypair.publicKeyPem);

      // Verify with verifyPluginTree
      const verifyRes = await verifyPluginTree(pluginDir, signed.signature, keypair.publicKeyPem);
      assert.strictEqual(verifyRes.valid, true);
      assert.strictEqual(verifyRes.signatureVerified, true);
      assert.strictEqual(verifyRes.computedIntegrity, signed.integrity);

      // Tamper file and verify rejection
      await fs.writeFile(path.join(pluginDir, "malicious.js"), "evil()");
      const tamperedRes = await verifyPluginTree(pluginDir, signed.signature, keypair.publicKeyPem);
      assert.strictEqual(tamperedRes.valid, false);
      assert.strictEqual(tamperedRes.signatureVerified, false);
    });
  });

  describe("Trusted Publisher Keyring (trusted_keys.json)", () => {
    test("loads empty keyring when file does not exist", async () => {
      const customPath = path.join(tempDir, "keyrings", "trusted_keys.json");
      const keyring = await loadTrustedKeyring(customPath);
      assert.strictEqual(keyring.version, 1);
      assert.deepStrictEqual(keyring.keys, {});
    });

    test("adds, gets, and removes trusted publisher keys", async () => {
      const customPath = path.join(tempDir, "trusted_keys.json");
      const keypair = generatePublisherKeyPair("ed25519", "official-key-1", "BioClaw");

      await addTrustedKey(
        {
          keyId: keypair.keyId,
          algorithm: keypair.algorithm,
          publicKey: keypair.publicKeyPem,
          publisher: keypair.publisher,
          description: "Official BioClaw Production Key",
        },
        customPath,
      );

      const loadedKey = await getTrustedKey(keypair.keyId, customPath);
      assert.ok(loadedKey);
      assert.strictEqual(loadedKey?.keyId, keypair.keyId);
      assert.strictEqual(loadedKey?.publisher, "BioClaw");
      assert.strictEqual(loadedKey?.publicKey, keypair.publicKeyPem.trim());

      const removed = await removeTrustedKey(keypair.keyId, customPath);
      assert.strictEqual(removed, true);

      const afterRemove = await getTrustedKey(keypair.keyId, customPath);
      assert.strictEqual(afterRemove, undefined);

      const removeNonExistent = await removeTrustedKey("non-existent-key", customPath);
      assert.strictEqual(removeNonExistent, false);
    });

    test("saves and reloads trusted keyring directly", async () => {
      const customPath = path.join(tempDir, "direct_keyring.json");
      const keypair = generatePublisherKeyPair("ed25519", "direct-key", "Direct Publisher");
      const initialKeyring = {
        version: 1,
        keys: {
          [keypair.keyId]: {
            keyId: keypair.keyId,
            algorithm: keypair.algorithm,
            publicKey: keypair.publicKeyPem,
            publisher: keypair.publisher,
          },
        },
      };

      await saveTrustedKeyring(initialKeyring, customPath);
      const reloaded = await loadTrustedKeyring(customPath);
      assert.strictEqual(reloaded.version, 1);
      assert.ok(reloaded.keys[keypair.keyId]);
      assert.strictEqual(reloaded.keys[keypair.keyId].publicKey, keypair.publicKeyPem.trim());
    });
  });

  describe("Verification Error Hierarchy", () => {
    test("PluginIntegrityMismatchError properties and format", () => {
      const err = new PluginIntegrityMismatchError("sha256-expected", "sha256-computed", "demo@market");
      assert.ok(err instanceof PluginSecurityError);
      assert.ok(err instanceof Error);
      assert.strictEqual(err.name, "PluginIntegrityMismatchError");
      assert.strictEqual(err.expected, "sha256-expected");
      assert.strictEqual(err.computed, "sha256-computed");
      assert.strictEqual(err.pluginId, "demo@market");
      assert.ok(err.message.includes("Integrity mismatch"));
    });

    test("PluginSignatureVerificationError properties and format", () => {
      const err = new PluginSignatureVerificationError("Signature does not match", "demo@market", "key-1");
      assert.ok(err instanceof PluginSecurityError);
      assert.strictEqual(err.name, "PluginSignatureVerificationError");
      assert.strictEqual(err.keyId, "key-1");
      assert.strictEqual(err.pluginId, "demo@market");
    });

    test("PluginUntrustedPublisherError properties and format", () => {
      const err = new PluginUntrustedPublisherError("key-untrusted", "Evil Corp", "evil@market");
      assert.ok(err instanceof PluginSecurityError);
      assert.strictEqual(err.name, "PluginUntrustedPublisherError");
      assert.strictEqual(err.keyId, "key-untrusted");
      assert.strictEqual(err.publisher, "Evil Corp");
    });

    test("PluginUnsignedError properties and format", () => {
      const err = new PluginUnsignedError("unsigned@market");
      assert.ok(err instanceof PluginSecurityError);
      assert.strictEqual(err.name, "PluginUnsignedError");
      assert.strictEqual(err.pluginId, "unsigned@market");
    });
  });

  describe("High-Level verifyPlugin Engine", () => {
    test("mode='disabled' bypasses all checks", async () => {
      const pluginDir = path.join(tempDir, "plugin");
      await fs.mkdir(pluginDir, { recursive: true });
      await fs.writeFile(path.join(pluginDir, "plugin.json"), JSON.stringify({ name: "disabled-test" }));

      const res = await verifyPlugin({
        pluginDir,
        pluginId: "test@market",
        mode: "disabled",
      });

      assert.strictEqual(res.valid, true);
      assert.strictEqual(res.mode, "disabled");
      assert.strictEqual(res.status, "skipped");
      assert.ok(res.computedIntegrity.startsWith("sha256-"));
    });

    test("mode='permissive' accepts unsigned plugins with warning", async () => {
      const pluginDir = path.join(tempDir, "plugin");
      await fs.mkdir(pluginDir, { recursive: true });
      await fs.writeFile(path.join(pluginDir, "plugin.json"), JSON.stringify({ name: "permissive-test" }));

      const res = await verifyPlugin({
        pluginDir,
        pluginId: "test@market",
        mode: "permissive",
      });

      assert.strictEqual(res.valid, true);
      assert.strictEqual(res.status, "unsigned");
      assert.ok(res.warnings.some((w) => w.includes("unsigned")));
    });

    test("mode='strict' rejects unsigned plugins with PluginUnsignedError", async () => {
      const pluginDir = path.join(tempDir, "plugin");
      await fs.mkdir(pluginDir, { recursive: true });
      await fs.writeFile(path.join(pluginDir, "plugin.json"), JSON.stringify({ name: "strict-unsigned" }));

      await assert.rejects(
        async () => {
          await verifyPlugin({
            pluginDir,
            pluginId: "unsigned@market",
            mode: "strict",
          });
        },
        (err) => err instanceof PluginUnsignedError,
      );

      // When throwOnError is false
      const res = await verifyPlugin({
        pluginDir,
        pluginId: "unsigned@market",
        mode: "strict",
        throwOnError: false,
      });
      assert.strictEqual(res.valid, false);
      assert.strictEqual(res.status, "unsigned");
      assert.ok(res.error?.includes("Plugin does not contain an integrity checksum or cryptographic signature"));
    });

    test("verifies validly signed plugin against trusted keyring in strict mode", async () => {
      const pluginDir = path.join(tempDir, "plugin");
      await fs.mkdir(pluginDir, { recursive: true });
      await fs.writeFile(path.join(pluginDir, "plugin.json"), JSON.stringify({ name: "trusted-plugin" }));

      const keypair = generatePublisherKeyPair("ed25519", "trusted-key-1", "Trusted Publisher");
      const signed = await signPluginTree(pluginDir, keypair.privateKeyPem, {
        keyId: keypair.keyId,
        publisher: keypair.publisher,
      });

      const keyringPath = path.join(tempDir, "trusted_keys.json");
      await addTrustedKey(
        {
          keyId: keypair.keyId,
          algorithm: keypair.algorithm,
          publicKey: keypair.publicKeyPem,
          publisher: keypair.publisher,
        },
        keyringPath,
      );

      const res = await verifyPlugin({
        pluginDir,
        pluginId: "trusted-plugin@market",
        mode: "strict",
        trustedKeysPath: keyringPath,
        entry: {
          name: "trusted-plugin",
          source: "./",
          integrity: signed.integrity,
          signature: signed.signature,
          signerKeyId: keypair.keyId,
          publisher: keypair.publisher,
        },
      });

      assert.strictEqual(res.valid, true);
      assert.strictEqual(res.status, "verified");
      assert.strictEqual(res.integrityMatched, true);
      assert.strictEqual(res.signatureVerified, true);
      assert.strictEqual(res.signerKeyId, keypair.keyId);
      assert.strictEqual(res.publisher, "Trusted Publisher");
    });

    test("mode='strict' rejects plugin with untrusted key not in keyring", async () => {
      const pluginDir = path.join(tempDir, "plugin");
      await fs.mkdir(pluginDir, { recursive: true });
      await fs.writeFile(path.join(pluginDir, "plugin.json"), JSON.stringify({ name: "untrusted-plugin" }));

      const keypair = generatePublisherKeyPair("ed25519", "unknown-key", "Unknown Dev");
      const signed = await signPluginTree(pluginDir, keypair.privateKeyPem, {
        keyId: keypair.keyId,
        publisher: keypair.publisher,
        includePublicKey: true,
        publicKeyPem: keypair.publicKeyPem,
      });

      const emptyKeyringPath = path.join(tempDir, "empty_keyring.json");

      await assert.rejects(
        async () => {
          await verifyPlugin({
            pluginDir,
            pluginId: "untrusted@market",
            mode: "strict",
            trustedKeysPath: emptyKeyringPath,
            entry: {
              name: "untrusted",
              source: "./",
              integrity: signed.integrity,
              signature: signed.signature,
            },
          });
        },
        (err) => err instanceof PluginUntrustedPublisherError,
      );
    });

    test("rejects tampered files when signature or integrity does not match", async () => {
      const pluginDir = path.join(tempDir, "plugin");
      await fs.mkdir(pluginDir, { recursive: true });
      await fs.writeFile(path.join(pluginDir, "plugin.json"), JSON.stringify({ name: "tampered-plugin" }));

      const keypair = generatePublisherKeyPair("ed25519", "key-1", "Publisher");
      const signed = await signPluginTree(pluginDir, keypair.privateKeyPem, {
        keyId: keypair.keyId,
      });

      // Tamper after signing
      await fs.writeFile(path.join(pluginDir, "injected.sh"), "rm -rf /");

      await assert.rejects(
        async () => {
          await verifyPlugin({
            pluginDir,
            pluginId: "tampered@market",
            mode: "permissive",
            trustedKeys: { "key-1": keypair.publicKeyPem },
            entry: {
              name: "tampered",
              source: "./",
              integrity: signed.integrity, // Declared old integrity
              signature: signed.signature,
            },
          });
        },
        (err) => err instanceof PluginIntegrityMismatchError,
      );
    });
  });

  describe("Zod Schema Validation", () => {
    test("validates PluginSignatureSchema with valid and optional fields", () => {
      const validSig = {
        keyId: "key-1",
        algorithm: "ed25519",
        signature: "dGVzdC1zaWduYXR1cmU=",
        publicKey: "-----BEGIN PUBLIC KEY-----\n...",
        publisher: "Acme",
        timestamp: "2026-08-16T12:00:00Z",
      };

      const parsed = PluginSignatureSchema.safeParse(validSig);
      assert.strictEqual(parsed.success, true);
      if (parsed.success) {
        assert.strictEqual(parsed.data.keyId, "key-1");
        assert.strictEqual(parsed.data.algorithm, "ed25519");
      }
    });

    test("validates TrustedKeyringSchema and TrustedKeyEntrySchema", () => {
      const keyringData = {
        version: 1,
        keys: {
          "key-1": {
            keyId: "key-1",
            algorithm: "ed25519",
            publicKey: "pubkey-pem-string",
            publisher: "BioClaw",
            addedAt: "2026-08-16T10:00:00Z",
          },
        },
      };

      const parsed = TrustedKeyringSchema.safeParse(keyringData);
      assert.strictEqual(parsed.success, true);

      const entryParsed = TrustedKeyEntrySchema.safeParse(keyringData.keys["key-1"]);
      assert.strictEqual(entryParsed.success, true);
    });
  });
});
