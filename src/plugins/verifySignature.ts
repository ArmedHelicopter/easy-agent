/**
 * Cryptographic Plugin Integrity & Signature Verification Engine (M10-B / WP-M10-02b).
 *
 * This module implements a robust supply chain security layer for marketplace plugins:
 * 1. Deterministic SHA-256 tree hashing across platforms (canonical POSIX order & framing).
 * 2. Multi-algorithm digital signature verification (Ed25519, RSA-SHA256, ECDSA-SHA256).
 * 3. Publisher keyring management (`trusted_keys.json`).
 * 4. Strict vs. permissive vs. disabled verification modes.
 * 5. Deterministic signing utilities for marketplace publishers and automated test suites.
 */

import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { getPluginsRoot } from "./paths.js";
import {
  type PluginManifest,
  type MarketplacePluginEntry,
  type PluginSignature,
  type TrustedKeyEntry,
  type TrustedKeyring,
  TrustedKeyringSchema,
} from "./schemas.js";

// ─── Custom Security Error Hierarchy ──────────────────────────────────

export class PluginSecurityError extends Error {
  readonly pluginId?: string;

  constructor(message: string, pluginId?: string) {
    super(pluginId ? `[PluginSecurity: ${pluginId}] ${message}` : `[PluginSecurity] ${message}`);
    this.name = "PluginSecurityError";
    this.pluginId = pluginId;
  }
}

export class PluginIntegrityMismatchError extends PluginSecurityError {
  readonly expected: string;
  readonly computed: string;

  constructor(expected: string, computed: string, pluginId?: string) {
    super(
      `Integrity mismatch: declared hash "${expected}" does not match computed tree hash "${computed}". The plugin files may have been tampered with or corrupted.`,
      pluginId,
    );
    this.name = "PluginIntegrityMismatchError";
    this.expected = expected;
    this.computed = computed;
  }
}

export class PluginSignatureVerificationError extends PluginSecurityError {
  readonly keyId?: string;

  constructor(reason: string, pluginId?: string, keyId?: string) {
    super(
      `Cryptographic signature verification failed${keyId ? ` for key "${keyId}"` : ""}: ${reason}`,
      pluginId,
    );
    this.name = "PluginSignatureVerificationError";
    this.keyId = keyId;
  }
}

export class PluginUntrustedPublisherError extends PluginSecurityError {
  readonly keyId?: string;
  readonly publisher?: string;

  constructor(keyId?: string, publisher?: string, pluginId?: string) {
    super(
      `Signer key "${keyId ?? "unknown"}" ${publisher ? `(publisher: ${publisher}) ` : ""}is not present in trusted publisher keyring (~/.easy-agent/plugins/trusted_keys.json). Installation rejected under strict security policy.`,
      pluginId,
    );
    this.name = "PluginUntrustedPublisherError";
    this.keyId = keyId;
    this.publisher = publisher;
  }
}

export class PluginUnsignedError extends PluginSecurityError {
  constructor(pluginId?: string) {
    super(
      "Plugin does not contain an integrity checksum or cryptographic signature. Installation rejected under strict verification policy.",
      pluginId,
    );
    this.name = "PluginUnsignedError";
  }
}

// ─── Deterministic Tree Hashing ───────────────────────────────────────

export interface TreeHashOptions {
  /** Additional relative glob or path substrings to exclude from hashing. */
  exclude?: string[];
}

const DEFAULT_IGNORED_ENTRIES = new Set([
  ".git",
  ".DS_Store",
  "Thumbs.db",
  ".tmp",
]);

function shouldIgnoreEntry(name: string, relativePath: string, customExcludes?: string[]): boolean {
  if (DEFAULT_IGNORED_ENTRIES.has(name)) return true;
  // Ignore temp swap and lock files
  if (name.endsWith("~") || name.endsWith(".swp") || name.endsWith(".swo") || name.endsWith(".tmp")) {
    return true;
  }
  if (name.startsWith(".pending-") || name.startsWith(".rollback-")) {
    return true;
  }
  if (customExcludes && customExcludes.some((ex) => relativePath.includes(ex) || name === ex)) {
    return true;
  }
  return false;
}

/**
 * Computes a deterministic SHA-256 tree hash over a directory.
 *
 * Algorithm details:
 * - Directory entries are sorted canonically using code point comparison.
 * - Relative paths are normalized to POSIX forward slashes (`/`).
 * - Null-delimited binary framing:
 *     dir\0<rel>\0
 *     link\0<rel>\0<target>\0
 *     file\0<rel>\0<bytes>\0
 *     other\0<rel>\0
 * - Returns the 64-character lowercase hex digest.
 */
export async function computeTreeHash(
  rootDirectory: string,
  options: TreeHashOptions = {},
): Promise<string> {
  const hash = crypto.createHash("sha256");

  async function walk(currentDir: string, relativeDir = ""): Promise<void> {
    let entries: import("node:fs").Dirent[];
    try {
      entries = (await fs.readdir(currentDir, { withFileTypes: true })) as import("node:fs").Dirent[];
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        return;
      }
      throw err;
    }

    // Canonical sorting by entry name
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    for (const entry of entries) {
      const posixRel = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
      if (shouldIgnoreEntry(entry.name, posixRel, options.exclude)) {
        continue;
      }

      const absolutePath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        hash.update(`dir\0${posixRel}\0`);
        await walk(absolutePath, posixRel);
      } else if (entry.isSymbolicLink()) {
        const linkTarget = await fs.readlink(absolutePath);
        const normalizedTarget = linkTarget.split(path.sep).join("/");
        hash.update(`link\0${posixRel}\0${normalizedTarget}\0`);
      } else if (entry.isFile()) {
        const content = await fs.readFile(absolutePath);
        hash.update(`file\0${posixRel}\0`);
        hash.update(content);
        hash.update("\0");
      } else {
        hash.update(`other\0${posixRel}\0`);
      }
    }
  }

  await walk(rootDirectory);
  return hash.digest("hex");
}

/** Formats a 64-character hex hash as standard SRI/integrity string: `sha256-<hex>`. */
export function formatIntegrity(hashHex: string): string {
  const clean = normalizeIntegrity(hashHex);
  return `sha256-${clean}`;
}

/** Extracts the clean 64-character lowercase hex digest from an integrity string or bare hex. */
export function normalizeIntegrity(integrity: string | undefined | null): string {
  if (!integrity) return "";
  const trimmed = integrity.trim().toLowerCase();
  if (trimmed.startsWith("sha256-")) {
    return trimmed.slice(7);
  }
  if (trimmed.startsWith("sha256:")) {
    return trimmed.slice(7);
  }
  return trimmed;
}

/** Validates whether a string matches expected SHA-256 integrity format. */
export function isIntegrityFormatValid(integrity: string | undefined | null): boolean {
  if (!integrity) return false;
  const hex = normalizeIntegrity(integrity);
  return /^[a-f0-9]{64}$/.test(hex);
}

// ─── Keyring Management (trusted_keys.json) ───────────────────────────

export function getTrustedKeysPath(): string {
  return path.join(getPluginsRoot(), "trusted_keys.json");
}

/**
 * Loads the trusted publisher keyring from disk. If the file does not exist,
 * returns an empty default keyring.
 */
export async function loadTrustedKeyring(customPath?: string): Promise<TrustedKeyring> {
  const keyringPath = customPath ?? getTrustedKeysPath();
  try {
    const raw = await fs.readFile(keyringPath, "utf-8");
    const json = JSON.parse(raw);
    const parsed = TrustedKeyringSchema.safeParse(json);
    if (parsed.success) {
      return parsed.data;
    }
    return { version: 1, keys: {} };
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { version: 1, keys: {} };
    }
    return { version: 1, keys: {} };
  }
}

/** Saves the trusted publisher keyring to disk atomically. */
export async function saveTrustedKeyring(
  keyring: TrustedKeyring,
  customPath?: string,
): Promise<void> {
  const keyringPath = customPath ?? getTrustedKeysPath();
  await fs.mkdir(path.dirname(keyringPath), { recursive: true });
  const tmpPath = `${keyringPath}.tmp-${process.pid}-${Date.now()}`;
  await fs.writeFile(tmpPath, JSON.stringify(keyring, null, 2), "utf-8");
  await fs.rename(tmpPath, keyringPath);
}

/** Adds or updates a trusted publisher public key in the keyring. */
export async function addTrustedKey(
  entry: TrustedKeyEntry,
  customPath?: string,
): Promise<void> {
  const keyring = await loadTrustedKeyring(customPath);
  keyring.keys[entry.keyId] = {
    ...entry,
    addedAt: entry.addedAt ?? new Date().toISOString(),
  };
  await saveTrustedKeyring(keyring, customPath);
}

/** Removes a trusted key by ID from the keyring. Returns true if key was present. */
export async function removeTrustedKey(
  keyId: string,
  customPath?: string,
): Promise<boolean> {
  const keyring = await loadTrustedKeyring(customPath);
  if (!keyring.keys[keyId]) {
    return false;
  }
  delete keyring.keys[keyId];
  await saveTrustedKeyring(keyring, customPath);
  return true;
}

/** Retrieves a trusted key entry by ID from the keyring. */
export async function getTrustedKey(
  keyId: string,
  customPath?: string,
): Promise<TrustedKeyEntry | undefined> {
  const keyring = await loadTrustedKeyring(customPath);
  return keyring.keys[keyId];
}

// ─── Cryptographic Signature Generation & Verification ────────────────

export interface KeyPairResult {
  keyId: string;
  algorithm: "ed25519" | "rsa-sha256" | "ecdsa-sha256";
  publicKeyPem: string;
  privateKeyPem: string;
  publisher?: string;
}

/** Generates a cryptographic keypair for testing or publisher signing. */
export function generatePublisherKeyPair(
  algorithm: "ed25519" | "rsa-sha256" | "ecdsa-sha256" = "ed25519",
  keyId?: string,
  publisher?: string,
): KeyPairResult {
  const normAlgo = normalizeAlgorithm(algorithm);
  let publicKeyPem: string;
  let privateKeyPem: string;

  if (normAlgo === "ed25519") {
    const pair = crypto.generateKeyPairSync("ed25519", {
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    publicKeyPem = pair.publicKey;
    privateKeyPem = pair.privateKey;
  } else if (normAlgo === "rsa-sha256") {
    const pair = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    publicKeyPem = pair.publicKey;
    privateKeyPem = pair.privateKey;
  } else if (normAlgo === "ecdsa-sha256") {
    const pair = crypto.generateKeyPairSync("ec", {
      namedCurve: "P-256",
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    publicKeyPem = pair.publicKey;
    privateKeyPem = pair.privateKey;
  } else {
    throw new Error(`Unsupported algorithm: ${algorithm}`);
  }

  const generatedKeyId =
    keyId ??
    `key-${normAlgo}-${crypto
      .createHash("sha256")
      .update(publicKeyPem)
      .digest("hex")
      .slice(0, 12)}`;

  return {
    keyId: generatedKeyId,
    algorithm: normAlgo,
    publicKeyPem,
    privateKeyPem,
    publisher,
  };
}

/** Signs arbitrary data buffer or string with private key. Returns Base64 signature. */
export function signData(
  data: Buffer | string,
  privateKeyPem: string | crypto.KeyObject,
  algorithm: "ed25519" | "rsa-sha256" | "ecdsa-sha256" = "ed25519",
): string {
  const dataBuf = typeof data === "string" ? Buffer.from(data, "utf-8") : data;
  const normAlgo = normalizeAlgorithm(algorithm);

  let signature: Buffer;
  if (normAlgo === "ed25519") {
    signature = crypto.sign(null, dataBuf, privateKeyPem);
  } else if (normAlgo === "rsa-sha256" || normAlgo === "ecdsa-sha256") {
    signature = crypto.sign("SHA256", dataBuf, privateKeyPem);
  } else {
    throw new Error(`Unsupported signature algorithm: ${algorithm}`);
  }

  return signature.toString("base64");
}

export interface SignPluginOptions {
  algorithm?: "ed25519" | "rsa-sha256" | "ecdsa-sha256";
  keyId?: string;
  signerKeyId?: string;
  publisher?: string;
  includePublicKey?: boolean;
  publicKeyPem?: string;
}

/** Signs a plugin directory tree and returns integrity checksum + signature payload. */
export async function signPluginTree(
  pluginDir: string,
  privateKeyPem: string | crypto.KeyObject,
  options: SignPluginOptions = {},
): Promise<{ integrity: string; signature: PluginSignature; hashHex: string }> {
  const algorithm = normalizeAlgorithm(options.algorithm ?? "ed25519");
  const hashHex = await computeTreeHash(pluginDir);
  const integrity = formatIntegrity(hashHex);

  const payload = Buffer.from(hashHex, "utf-8");
  const sigBase64 = signData(payload, privateKeyPem, algorithm);

  const keyId = options.keyId ?? options.signerKeyId ?? "key-default";

  const sigObject: PluginSignature = {
    keyId,
    signerKeyId: keyId,
    algorithm,
    signature: sigBase64,
    ...(options.publisher ? { publisher: options.publisher } : {}),
    ...(options.includePublicKey && options.publicKeyPem
      ? { publicKey: options.publicKeyPem }
      : {}),
    timestamp: new Date().toISOString(),
  };

  return {
    integrity,
    signature: sigObject,
    hashHex,
  };
}

/** Normalizes algorithm name to standard enum string. */
export function normalizeAlgorithm(
  algo?: string,
): "ed25519" | "rsa-sha256" | "ecdsa-sha256" {
  if (!algo) return "ed25519";
  const lower = algo.trim().toLowerCase();
  if (lower === "ed25519") return "ed25519";
  if (lower === "rsa-sha256" || lower === "rsa" || lower === "rsa256") return "rsa-sha256";
  if (lower === "ecdsa-sha256" || lower === "ecdsa" || lower === "ec-sha256") return "ecdsa-sha256";
  return "ed25519";
}

function parsePublicKeyObject(
  key: string | Buffer | crypto.KeyObject,
  algorithm: string,
): crypto.KeyObject {
  if (typeof key !== "string" && !Buffer.isBuffer(key)) {
    return key;
  }

  if (typeof key === "string") {
    const trimmed = key.trim();
    if (trimmed.includes("-----BEGIN")) {
      return crypto.createPublicKey(trimmed);
    }
    // Base64 or Hex DER key
    try {
      const buf = Buffer.from(trimmed, "base64");
      if (buf.length === 32 && algorithm === "ed25519") {
        const spkiPrefix = Buffer.from("302a300506032b6570032100", "hex");
        return crypto.createPublicKey({
          key: Buffer.concat([spkiPrefix, buf]),
          format: "der",
          type: "spki",
        });
      }
      return crypto.createPublicKey({ key: buf, format: "der", type: "spki" });
    } catch {
      try {
        const buf = Buffer.from(trimmed, "hex");
        if (buf.length === 32 && algorithm === "ed25519") {
          const spkiPrefix = Buffer.from("302a300506032b6570032100", "hex");
          return crypto.createPublicKey({
            key: Buffer.concat([spkiPrefix, buf]),
            format: "der",
            type: "spki",
          });
        }
        return crypto.createPublicKey({ key: buf, format: "der", type: "spki" });
      } catch {
        return crypto.createPublicKey(trimmed);
      }
    }
  }

  return crypto.createPublicKey({ key, format: "der", type: "spki" });
}

function parseSignatureBuffer(sig: string | Buffer): Buffer {
  if (Buffer.isBuffer(sig)) return sig;
  const trimmed = sig.trim();
  // If hex string (e.g. 128 hex chars for 64-byte Ed25519 signature)
  if (/^[0-9a-fA-F]+$/.test(trimmed) && trimmed.length % 2 === 0 && !trimmed.endsWith("=")) {
    if (trimmed.length === 128 || trimmed.length === 256 || trimmed.length === 512) {
      return Buffer.from(trimmed, "hex");
    }
  }
  try {
    const b64 = Buffer.from(trimmed, "base64");
    if (b64.length > 0) return b64;
  } catch {}
  return Buffer.from(trimmed, "hex");
}

/**
 * Verifies a digital signature against data buffer using specified public key.
 * Tries standard candidate encodings of hash payload.
 */
export function verifyCryptoSignature(
  data: Buffer | string,
  signature: string | Buffer,
  publicKey: string | Buffer | crypto.KeyObject,
  algorithm = "ed25519",
): boolean {
  const normAlgo = normalizeAlgorithm(algorithm);

  let keyObj: crypto.KeyObject;
  try {
    keyObj = parsePublicKeyObject(publicKey, normAlgo);
  } catch {
    return false;
  }

  let sigBuf: Buffer;
  try {
    sigBuf = parseSignatureBuffer(signature);
  } catch {
    return false;
  }

  const rawDataBuf = typeof data === "string" ? Buffer.from(data, "utf-8") : data;
  const hexString = typeof data === "string" ? normalizeIntegrity(data) : data.toString("hex");

  // Candidates for signature target representation
  const candidates: Buffer[] = [
    rawDataBuf,
    Buffer.from(hexString, "utf-8"),
    Buffer.from(hexString, "hex"),
    Buffer.from(`sha256-${hexString}`, "utf-8"),
    Buffer.from(`sha256:${hexString}`, "utf-8"),
  ];

  for (const candidate of candidates) {
    try {
      let ok = false;
      if (normAlgo === "ed25519") {
        ok = crypto.verify(null, candidate, keyObj, sigBuf);
      } else if (normAlgo === "rsa-sha256" || normAlgo === "ecdsa-sha256") {
        ok = crypto.verify("SHA256", candidate, keyObj, sigBuf);
      }
      if (ok) return true;
    } catch {}
  }

  return false;
}

// ─── High-Level Verification Pipeline ─────────────────────────────────

export type VerificationMode = "strict" | "permissive" | "disabled";

export interface VerifyPluginOptions {
  pluginDir: string;
  pluginId?: string;
  entry?: MarketplacePluginEntry;
  manifest?: PluginManifest;
  mode?: VerificationMode;
  trustedKeysPath?: string;
  trustedKeyring?: TrustedKeyring;
  trustedKeys?: Record<string, TrustedKeyEntry | string>;
  expectedFingerprint?: string;
  throwOnError?: boolean;
}

export interface PluginVerificationResult {
  valid: boolean;
  mode: VerificationMode;
  status:
    | "verified"
    | "unsigned"
    | "mismatched"
    | "tampered"
    | "untrusted_key"
    | "skipped";
  computedIntegrity: string;
  computedHashHex: string;
  declaredIntegrity?: string;
  integrityMatched?: boolean;
  signatureVerified?: boolean;
  signerKeyId?: string;
  publisher?: string;
  error?: string;
  warnings: string[];
}

/**
 * Core verification engine for marketplace plugins.
 *
 * Checks:
 * 1. Mode check (disabled skips verification).
 * 2. Tree hash computation.
 * 3. Declared integrity vs computed tree hash match.
 * 4. Digital signature verification against trusted publisher keyring.
 * 5. Policy enforcement (strict mode rejects unsigned or untrusted plugins).
 */
export async function verifyPlugin(
  options: VerifyPluginOptions,
): Promise<PluginVerificationResult> {
  const mode: VerificationMode = options.mode ?? "permissive";
  const shouldThrow = options.throwOnError !== false;
  const warnings: string[] = [];

  const computedHashHex = await computeTreeHash(options.pluginDir);
  const computedIntegrity = formatIntegrity(computedHashHex);

  if (mode === "disabled") {
    return {
      valid: true,
      mode,
      status: "skipped",
      computedIntegrity,
      computedHashHex,
      warnings,
    };
  }

  // Extract declared integrity from catalog entry or manifest
  const declaredIntegrityRaw = options.entry?.integrity ?? options.manifest?.integrity;
  const declaredIntegrity = declaredIntegrityRaw ? formatIntegrity(declaredIntegrityRaw) : undefined;
  const declaredHashHex = normalizeIntegrity(declaredIntegrityRaw);

  // Extract signature object from catalog entry or manifest
  const rawSig = options.entry?.signature ?? options.manifest?.signature;
  let signatureObj: PluginSignature | undefined;
  if (typeof rawSig === "string") {
    signatureObj = {
      signature: rawSig,
      algorithm: "ed25519",
      keyId: options.entry?.signerKeyId ?? options.manifest?.signerKeyId,
    };
  } else if (rawSig && typeof rawSig === "object") {
    signatureObj = rawSig;
  }

  const signerKeyId =
    options.entry?.signerKeyId ??
    options.manifest?.signerKeyId ??
    signatureObj?.keyId ??
    signatureObj?.signerKeyId;

  const publisher =
    options.entry?.publisher ??
    options.manifest?.publisher ??
    signatureObj?.publisher;

  // 1. Expected fingerprint check (TOCTOU UI preflight confirmation)
  if (options.expectedFingerprint) {
    const expectedHex = normalizeIntegrity(options.expectedFingerprint);
    if (expectedHex !== computedHashHex) {
      const err = new PluginIntegrityMismatchError(
        options.expectedFingerprint,
        computedIntegrity,
        options.pluginId,
      );
      if (shouldThrow) throw err;
      return {
        valid: false,
        mode,
        status: "tampered",
        computedIntegrity,
        computedHashHex,
        declaredIntegrity,
        integrityMatched: false,
        signerKeyId,
        publisher,
        error: err.message,
        warnings,
      };
    }
  }

  // 2. Declared integrity checksum verification
  let integrityMatched: boolean | undefined;
  if (declaredHashHex) {
    if (declaredHashHex !== computedHashHex) {
      const err = new PluginIntegrityMismatchError(
        declaredIntegrity ?? declaredIntegrityRaw!,
        computedIntegrity,
        options.pluginId,
      );
      if (shouldThrow) throw err;
      return {
        valid: false,
        mode,
        status: "mismatched",
        computedIntegrity,
        computedHashHex,
        declaredIntegrity,
        integrityMatched: false,
        signerKeyId,
        publisher,
        error: err.message,
        warnings,
      };
    }
    integrityMatched = true;
  }

  // 3. Digital Signature verification
  let signatureVerified: boolean | undefined;
  let isUntrustedKey = false;
  if (signatureObj) {
    const algo = normalizeAlgorithm(signatureObj.algorithm);

    // Resolve public key
    let trustedKeyEntry: TrustedKeyEntry | undefined;
    let publicKeyPem: string | undefined;

    // Check in-memory keys
    if (signerKeyId && options.trustedKeys && options.trustedKeys[signerKeyId]) {
      const k = options.trustedKeys[signerKeyId];
      if (typeof k === "string") {
        publicKeyPem = k;
      } else {
        trustedKeyEntry = k;
        publicKeyPem = k.publicKey;
      }
    }

    // Check in-memory or on-disk keyring
    if (!publicKeyPem && signerKeyId) {
      const keyring =
        options.trustedKeyring ?? (await loadTrustedKeyring(options.trustedKeysPath));
      trustedKeyEntry = keyring.keys[signerKeyId];
      if (trustedKeyEntry) {
        publicKeyPem = trustedKeyEntry.publicKey;
      }
    }

    // Check embedded public key if not in keyring
    isUntrustedKey = !publicKeyPem;
    if (!publicKeyPem && signatureObj.publicKey) {
      publicKeyPem = signatureObj.publicKey;
    }

    if (!publicKeyPem) {
      const err = new PluginUntrustedPublisherError(signerKeyId, publisher, options.pluginId);
      if (mode === "strict") {
        if (shouldThrow) throw err;
        return {
          valid: false,
          mode,
          status: "untrusted_key",
          computedIntegrity,
          computedHashHex,
          declaredIntegrity,
          integrityMatched,
          signerKeyId,
          publisher,
          error: err.message,
          warnings,
        };
      }
      warnings.push(err.message);
    } else {
      if (isUntrustedKey) {
        const err = new PluginUntrustedPublisherError(signerKeyId, publisher, options.pluginId);
        if (mode === "strict") {
          if (shouldThrow) throw err;
          return {
            valid: false,
            mode,
            status: "untrusted_key",
            computedIntegrity,
            computedHashHex,
            declaredIntegrity,
            integrityMatched,
            signerKeyId,
            publisher,
            error: err.message,
            warnings,
          };
        }
        warnings.push(err.message);
      }

      const sigValid = verifyCryptoSignature(
        computedHashHex,
        signatureObj.signature,
        publicKeyPem,
        algo,
      );

      if (!sigValid) {
        const err = new PluginSignatureVerificationError(
          `Signature does not match computed tree hash "${computedIntegrity}". The plugin content or signature has been modified.`,
          options.pluginId,
          signerKeyId,
        );
        if (shouldThrow) throw err;
        return {
          valid: false,
          mode,
          status: "tampered",
          computedIntegrity,
          computedHashHex,
          declaredIntegrity,
          integrityMatched,
          signatureVerified: false,
          signerKeyId,
          publisher,
          error: err.message,
          warnings,
        };
      }

      signatureVerified = true;
    }
  }

  // 4. Handle unsigned plugins under strict mode
  if (!signatureObj && !declaredHashHex) {
    if (mode === "strict") {
      const err = new PluginUnsignedError(options.pluginId);
      if (shouldThrow) throw err;
      return {
        valid: false,
        mode,
        status: "unsigned",
        computedIntegrity,
        computedHashHex,
        error: err.message,
        warnings,
      };
    }
    warnings.push(`Plugin "${options.pluginId ?? "unknown"}" is unsigned.`);
    return {
      valid: true,
      mode,
      status: "unsigned",
      computedIntegrity,
      computedHashHex,
      warnings,
    };
  }

  let finalStatus: "verified" | "unsigned" | "untrusted_key" = "unsigned";
  if (isUntrustedKey) {
    finalStatus = "untrusted_key";
  } else if (signatureVerified === true || (integrityMatched === true && !signatureObj)) {
    finalStatus = "verified";
  }

  return {
    valid: true,
    mode,
    status: finalStatus,
    computedIntegrity,
    computedHashHex,
    declaredIntegrity,
    integrityMatched,
    signatureVerified,
    signerKeyId,
    publisher,
    warnings,
  };
}

/**
 * Convenience helper to verify a directory tree against an expected signature or integrity hash.
 */
export async function verifyPluginTree(
  pluginDir: string,
  signatureOrIntegrity: PluginSignature | string,
  publicKey?: string | Buffer | crypto.KeyObject,
  options: {
    algorithm?: string;
    keyId?: string;
    expectedIntegrity?: string;
    exclude?: string[];
  } = {},
): Promise<{
  valid: boolean;
  computedIntegrity: string;
  computedHashHex: string;
  signatureVerified?: boolean;
  integrityMatched?: boolean;
  error?: string;
}> {
  const hashHex = await computeTreeHash(pluginDir, { exclude: options.exclude });
  const computedIntegrity = formatIntegrity(hashHex);

  let signatureVerified = false;
  let integrityMatched = false;

  if (typeof signatureOrIntegrity === "string") {
    if (
      signatureOrIntegrity.startsWith("sha256-") ||
      signatureOrIntegrity.startsWith("sha256:") ||
      /^[0-9a-fA-F]{64}$/.test(signatureOrIntegrity)
    ) {
      integrityMatched = normalizeIntegrity(signatureOrIntegrity) === hashHex;
      if (!integrityMatched) {
        return {
          valid: false,
          computedIntegrity,
          computedHashHex: hashHex,
          integrityMatched: false,
          error: `Integrity mismatch: expected ${signatureOrIntegrity}, computed ${computedIntegrity}`,
        };
      }
      return {
        valid: true,
        computedIntegrity,
        computedHashHex: hashHex,
        integrityMatched: true,
      };
    }
  }

  const sigObj: PluginSignature =
    typeof signatureOrIntegrity === "string"
      ? { signature: signatureOrIntegrity, algorithm: "ed25519" }
      : signatureOrIntegrity;

  if (options.expectedIntegrity) {
    integrityMatched = normalizeIntegrity(options.expectedIntegrity) === hashHex;
    if (!integrityMatched) {
      return {
        valid: false,
        computedIntegrity,
        computedHashHex: hashHex,
        integrityMatched: false,
        error: `Integrity mismatch: expected ${options.expectedIntegrity}, computed ${computedIntegrity}`,
      };
    }
  }

  if (publicKey) {
    const algo = sigObj.algorithm ?? options.algorithm ?? "ed25519";
    signatureVerified = verifyCryptoSignature(hashHex, sigObj.signature, publicKey, algo);
    if (!signatureVerified) {
      return {
        valid: false,
        computedIntegrity,
        computedHashHex: hashHex,
        signatureVerified: false,
        integrityMatched,
        error: "Signature verification failed",
      };
    }
  }

  return {
    valid: true,
    computedIntegrity,
    computedHashHex: hashHex,
    signatureVerified: publicKey ? signatureVerified : undefined,
    integrityMatched: options.expectedIntegrity ? integrityMatched : undefined,
  };
}

