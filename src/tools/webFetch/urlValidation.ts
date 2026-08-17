/**
 * WebFetch URL validation + SSRF guard (TOOLS-02).
 *
 * Reference: claude-code-source-code/src/tools/WebFetchTool/utils.ts
 * (`validateURL`). Replaces static matching with asynchronous pre-fetch DNS
 * resolution to guard against SSRF and DNS rebinding attacks targeting private,
 * loopback, link-local, and cloud metadata (169.254.169.254) addresses.
 */

import * as dns from "node:dns";
import * as net from "node:net";

const MAX_URL_LENGTH = 2000;

export interface UrlValidationSuccess {
  ok: true;
  valid: true;
  addresses: dns.LookupAddress[];
  pinnedIp: string;
  pinnedFamily: number;
  hostname: string;
  protocol: string;
}

export interface UrlValidationFailure {
  ok: false;
  valid: false;
  reason: string;
  error?: string;
}

export type UrlValidationResult = UrlValidationSuccess | UrlValidationFailure;

export function isPrivateIPv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return true;
  const octets = parts.map((p) => {
    if (!/^\d{1,3}$/.test(p)) return -1;
    const n = Number(p);
    return n >= 0 && n <= 255 ? n : -1;
  });
  if (octets.some((o) => o === -1)) return true; // malformed → treat as unsafe

  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8 ("this" network)
  if (a === 10) return true; // 10.0.0.0/8 (private)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata 169.254.169.254)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (private)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (private)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (carrier-grade NAT)
  if (a >= 224) return true; // 224.0.0.0/4 (multicast) and 240.0.0.0/4 (reserved / broadcast 255.255.255.255)
  return false;
}

export function isPrivateIPv6(rawHost: string): boolean {
  // URL hostnames keep IPv6 in brackets; strip them.
  const host = rawHost.replace(/^\[|\]$/g, "").toLowerCase();
  const cleanHost = host.split("%")[0] || ""; // strip zone identifier if any

  // 1. NAT64 Translation Prefix (64:ff9b::/96 and 64:ff9b:1::/48)
  if (
    cleanHost.startsWith("64:ff9b::") ||
    cleanHost.startsWith("0064:ff9b::") ||
    cleanHost.startsWith("0064:0ff9b::") ||
    cleanHost.startsWith("64:ff9b:0:0:0:0:") ||
    cleanHost.startsWith("0064:ff9b:0:0:0:0:")
  ) {
    const tail = cleanHost.includes("::")
      ? cleanHost.slice(cleanHost.indexOf("::") + 2)
      : cleanHost.split(":").slice(6).join(":");
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(tail)) {
      return isPrivateIPv4(tail);
    }
    const hexParts = tail.split(":");
    if (hexParts.length === 2) {
      const n1 = parseInt(hexParts[0] || "0", 16);
      const n2 = parseInt(hexParts[1] || "0", 16);
      if (!isNaN(n1) && !isNaN(n2)) {
        const a = (n1 >> 8) & 0xff;
        const b = n1 & 0xff;
        const c = (n2 >> 8) & 0xff;
        const d = n2 & 0xff;
        return isPrivateIPv4(`${a}.${b}.${c}.${d}`);
      }
    }
    return true; // malformed NAT64 -> treat as unsafe
  }

  // 2. IPv4-Mapped IPv6 (standard, zero-padded, or uncompressed, e.g. ::ffff:127.0.0.1 or 0:0:0:0:0:ffff:127.0.0.1)
  const mappedMatch = cleanHost.match(/(?:^|:)(?:ffff|0000:ffff):(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (mappedMatch) {
    return isPrivateIPv4(mappedMatch[1]!);
  }
  // Check hex notation in mapped IPv6 (e.g. ::ffff:7f00:0001 or 0:0:0:0:0:ffff:7f00:1)
  const mappedHexMatch = cleanHost.match(/(?:^|:)(?:ffff|0000:ffff):([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (mappedHexMatch) {
    const n1 = parseInt(mappedHexMatch[1]!, 16);
    const n2 = parseInt(mappedHexMatch[2]!, 16);
    if (!isNaN(n1) && !isNaN(n2)) {
      const a = (n1 >> 8) & 0xff;
      const b = n1 & 0xff;
      const c = (n2 >> 8) & 0xff;
      const d = n2 & 0xff;
      return isPrivateIPv4(`${a}.${b}.${c}.${d}`);
    }
  }

  // 3. 6to4 Prefix (2002::/16) - embeds IPv4 in the next 32 bits (bits 16..47)
  if (cleanHost.startsWith("2002:") || cleanHost.startsWith("2002::")) {
    const parts = cleanHost.split(":");
    if (parts.length >= 3) {
      const h1 = parseInt(parts[1] || "0", 16);
      const h2 = parseInt(parts[2] || "0", 16);
      if (!isNaN(h1) && !isNaN(h2)) {
        const a = (h1 >> 8) & 0xff;
        const b = h1 & 0xff;
        const c = (h2 >> 8) & 0xff;
        const d = h2 & 0xff;
        return isPrivateIPv4(`${a}.${b}.${c}.${d}`);
      }
    }
    return true; // malformed 6to4 -> treat as unsafe
  }

  // 4. Loopback & unspecified addresses
  if (
    cleanHost === "::1" ||
    cleanHost === "::" ||
    cleanHost === "0:0:0:0:0:0:0:1" ||
    cleanHost === "0:0:0:0:0:0:0:0" ||
    cleanHost === "0000:0000:0000:0000:0000:0000:0000:0001" ||
    cleanHost === "0000:0000:0000:0000:0000:0000:0000:0000"
  ) {
    return true; // loopback / unspecified
  }

  // Parse first hextet
  const firstHextetStr = cleanHost.split(":")[0];
  if (!firstHextetStr && cleanHost.startsWith("::")) {
    return false;
  }
  const firstHextet = parseInt(firstHextetStr || "0", 16);
  if (isNaN(firstHextet)) return true; // malformed → treat as unsafe

  // fe80::/10 (fe80 through febf) -> link-local
  if ((firstHextet & 0xffc0) === 0xfe80) return true;

  // fc00::/7 (fc00 through fdff) -> unique local
  if ((firstHextet & 0xfe00) === 0xfc00) return true;

  // ff00::/8 (ff00 through ffff) -> multicast
  if ((firstHextet & 0xff00) === 0xff00) return true;

  // 2001:db8::/32 (documentation)
  if (firstHextet === 0x2001) {
    const secondHextetStr = cleanHost.split(":")[1];
    if (secondHextetStr && parseInt(secondHextetStr, 16) === 0x0db8) {
      return true;
    }
  }

  return false;
}

function isBlockedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "localhost") return true;
  if (host.endsWith(".localhost")) return true;
  if (host.endsWith(".local")) return true; // mDNS
  if (host.endsWith(".internal")) return true; // common internal TLD (e.g. GCP metadata)
  if (host.endsWith(".lan")) return true;
  if (host.endsWith(".home.arpa")) return true;
  if (host.endsWith(".invalid")) return true;
  return false;
}

/**
 * Validate a URL for WebFetch. Rejects non-http(s) schemes, embedded
 * credentials, single-label hostnames, and any private/loopback/link-local/metadata
 * address (SSRF). Performs asynchronous DNS lookup on domain names.
 * Returns a structured result with a model-facing reason.
 */
export async function validateFetchUrl(url: string): Promise<UrlValidationResult> {
  if (typeof url !== "string" || url.length === 0) {
    return { ok: false, valid: false, reason: "URL is empty", error: "URL is empty" };
  }
  if (url.length > MAX_URL_LENGTH) {
    const msg = `URL exceeds ${MAX_URL_LENGTH} characters`;
    return { ok: false, valid: false, reason: msg, error: msg };
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    const msg = `Invalid URL "${url}"`;
    return { ok: false, valid: false, reason: msg, error: msg };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    const msg = `Unsupported protocol "${parsed.protocol}" (only http/https allowed)`;
    return { ok: false, valid: false, reason: msg, error: msg };
  }

  if (parsed.username || parsed.password) {
    const msg = "URLs with embedded credentials are not allowed";
    return { ok: false, valid: false, reason: msg, error: msg };
  }

  const hostname = parsed.hostname;

  // Check if hostname is an IPv4 literal
  if (net.isIPv4(hostname) || /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) {
    if (isPrivateIPv4(hostname)) {
      const msg = `Refusing to fetch a private/internal address (${hostname})`;
      return { ok: false, valid: false, reason: msg, error: msg };
    }
    return {
      ok: true,
      valid: true,
      addresses: [{ address: hostname, family: 4 }],
      pinnedIp: hostname,
      pinnedFamily: 4,
      hostname,
      protocol: parsed.protocol,
    };
  }

  // Check if hostname is an IPv6 literal (in brackets or raw)
  const cleanIpv6 = hostname.replace(/^\[|\]$/g, "");
  if (net.isIPv6(cleanIpv6) || hostname.includes(":")) {
    if (isPrivateIPv6(cleanIpv6)) {
      const msg = `Refusing to fetch a private/internal address (${hostname})`;
      return { ok: false, valid: false, reason: msg, error: msg };
    }
    return {
      ok: true,
      valid: true,
      addresses: [{ address: cleanIpv6, family: 6 }],
      pinnedIp: cleanIpv6,
      pinnedFamily: 6,
      hostname,
      protocol: parsed.protocol,
    };
  }

  // Static blocked domain names
  if (isBlockedHostname(hostname)) {
    const msg = `Refusing to fetch a private/internal address (${hostname})`;
    return { ok: false, valid: false, reason: msg, error: msg };
  }

  // Require a publicly resolvable hostname: at least two labels
  if (hostname.split(".").length < 2) {
    const msg = `Refusing to fetch non-public hostname "${hostname}"`;
    return { ok: false, valid: false, reason: msg, error: msg };
  }

  // Pre-fetch DNS resolution to prevent DNS rebinding and SSRF
  let addresses: dns.LookupAddress[];
  try {
    addresses = await dns.promises.lookup(hostname, { all: true });
  } catch {
    const msg = `Could not resolve hostname "${hostname}"`;
    return { ok: false, valid: false, reason: msg, error: msg };
  }

  if (!addresses || addresses.length === 0) {
    const msg = `No DNS records found for hostname "${hostname}"`;
    return { ok: false, valid: false, reason: msg, error: msg };
  }

  for (const entry of addresses) {
    const ip = entry.address;
    if (entry.family === 4 || net.isIPv4(ip)) {
      if (isPrivateIPv4(ip)) {
        const msg = `Refusing to fetch a private/internal address (${hostname} resolved to ${ip})`;
        return { ok: false, valid: false, reason: msg, error: msg };
      }
    } else if (entry.family === 6 || net.isIPv6(ip)) {
      if (isPrivateIPv6(ip)) {
        const msg = `Refusing to fetch a private/internal address (${hostname} resolved to ${ip})`;
        return { ok: false, valid: false, reason: msg, error: msg };
      }
    }
  }

  const primary = addresses[0];
  return {
    ok: true,
    valid: true,
    addresses,
    pinnedIp: primary.address,
    pinnedFamily: primary.family,
    hostname,
    protocol: parsed.protocol,
  };
}

export function extractHostname(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}
