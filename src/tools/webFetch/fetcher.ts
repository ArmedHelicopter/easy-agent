/**
 * WebFetch HTTP layer: controlled fetch + same-host redirect following +
 * HTML→markdown conversion + DNS-pinned socket connection (SSRF/rebinding defense).
 *
 * Reference: claude-code-source-code/src/tools/WebFetchTool/utils.ts
 * (`getWithPermittedRedirects`, `isPermittedRedirect`, `getURLMarkdownContent`).
 * Uses node:https/node:http with custom lookup dispatchers to pin socket connections
 * to pre-resolved, pre-validated IP addresses, completely eliminating TOCTOU DNS rebinding.
 */

import http from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";
import type * as dns from "node:dns";
import TurndownService from "turndown";
import { validateFetchUrl, type UrlValidationSuccess } from "./urlValidation.js";

const FETCH_TIMEOUT_MS = 60_000;

/** Parse a fetch URL without rewriting the scheme (DEF-36). */
export function createFetchTarget(url: string): URL {
  return new URL(url);
}
const MAX_REDIRECTS = 10;
const MAX_CONTENT_BYTES = 10 * 1024 * 1024; // 10MB
export const MAX_MARKDOWN_LENGTH = 100_000;

export interface FetchedContent {
  type: "content";
  content: string;
  contentType: string;
  status: number;
  statusText: string;
  bytes: number;
  /** True when the body was HTML that we converted to markdown. */
  converted: boolean;
}

export interface RedirectInfo {
  type: "redirect";
  originalUrl: string;
  redirectUrl: string;
  statusCode: number;
}

export type FetchResult = FetchedContent | RedirectInfo;

// Lazy singleton — Turndown construction builds ~15 rule objects; reuse it.
let turndown: TurndownService | undefined;
function getTurndown(): TurndownService {
  if (!turndown) {
    turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced" });
    // Drop noise that bloats the markdown and wastes tokens.
    turndown.remove(["script", "style", "noscript"] as unknown as TurndownService.Filter);
  }
  return turndown;
}

/**
 * Creates a custom DNS lookup function that returns the pre-resolved addresses.
 * Bypasses OS/network DNS resolution during socket connection to eliminate TOCTOU rebinding.
 */
export function createPinnedLookup(addresses: dns.LookupAddress[]): LookupFunction {
  return ((
    _hostname: string,
    options: unknown,
    callback: (err: NodeJS.ErrnoException | null, address: unknown, family?: number) => void,
  ) => {
    const cb = typeof options === "function" ? (options as typeof callback) : callback;
    const opts =
      typeof options === "object" && options !== null ? (options as { all?: boolean }) : {};
    if (opts.all) {
      cb(null, addresses as unknown as string, undefined);
    } else {
      const first = addresses[0]!;
      cb(null, first.address, first.family);
    }
  }) as LookupFunction;
}

/**
 * Whether a redirect is safe to auto-follow: same protocol/port, no embedded
 * credentials, and same host modulo a leading "www.".
 */
export function isPermittedRedirect(originalUrl: string, redirectUrl: string): boolean {
  try {
    const a = new URL(originalUrl);
    const b = new URL(redirectUrl);
    if (a.protocol !== b.protocol) return false;
    if (a.port !== b.port) return false;
    if (b.username || b.password) return false;
    const strip = (h: string) => h.replace(/^www\./, "");
    return strip(a.hostname) === strip(b.hostname);
  } catch {
    return false;
  }
}

function isBinaryContentType(contentType: string): boolean {
  const ct = contentType.toLowerCase();
  if (ct.startsWith("text/")) return false;
  if (ct.includes("json") || ct.includes("xml") || ct.includes("markdown")) return false;
  if (ct.includes("html")) return false;
  return true;
}

export interface RequestOptions {
  signal?: AbortSignal;
  headers?: Record<string, string>;
  depth?: number;
}

/**
 * Fetch a URL using pre-resolved IP pinning to prevent DNS rebinding attacks.
 */
export async function fetchWithIpPinning(
  url: string,
  ip: string,
  options?: RequestOptions,
): Promise<FetchResult> {
  const validation = await validateFetchUrl(url);
  if (!validation.ok) {
    throw new Error(validation.reason);
  }

  const addresses: dns.LookupAddress[] = [{ address: ip, family: ip.includes(":") ? 6 : 4 }];

  return executePinnedRequest(url, addresses, options);
}

/**
 * Low-level HTTP/HTTPS request execution with socket pinned to pre-resolved IPs.
 */
async function executePinnedRequest(
  url: string,
  addresses: dns.LookupAddress[],
  options?: RequestOptions,
): Promise<FetchResult> {
  const depth = options?.depth ?? 0;
  if (depth > MAX_REDIRECTS) {
    throw new Error(`Too many redirects (exceeded ${MAX_REDIRECTS})`);
  }

  // Honor the requested scheme. Unconditional http→https (DEF-36) broke
  // legitimate plaintext HTTP endpoints (LAN docs, internal registries).
  const targetUrl = createFetchTarget(url);
  const isHttps = targetUrl.protocol === "https:";
  const client = isHttps ? https : http;

  return new Promise<FetchResult>((resolve, reject) => {
    let settled = false;

    const timeoutTimer = setTimeout(() => {
      req.destroy();
      done(new Error(`Request timed out after ${FETCH_TIMEOUT_MS}ms`));
    }, FETCH_TIMEOUT_MS);

    const cleanup = () => {
      clearTimeout(timeoutTimer);
      if (options?.signal) {
        options.signal.removeEventListener("abort", onAbort);
      }
    };

    const done = (err: Error | null, res?: FetchResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else resolve(res!);
    };

    const onAbort = () => {
      req.destroy();
      done(new Error("Request aborted"));
    };

    if (options?.signal) {
      if (options.signal.aborted) {
        return reject(new Error("Request aborted"));
      }
      options.signal.addEventListener("abort", onAbort, { once: true });
    }

    const reqOptions: https.RequestOptions = {
      method: "GET",
      protocol: targetUrl.protocol,
      hostname: targetUrl.hostname,
      port: targetUrl.port ? Number(targetUrl.port) : isHttps ? 443 : 80,
      path: `${targetUrl.pathname || "/"}${targetUrl.search}`,
      servername: targetUrl.hostname,
      lookup: createPinnedLookup(addresses),
      headers: {
        Accept: "text/markdown, text/html, */*",
        "User-Agent": "easy-agent/0.1 (+https://github.com/easy-agent) WebFetch",
        Host: targetUrl.host,
        ...(options?.headers ?? {}),
      },
    };

    const req = client.request(reqOptions, async (res) => {
      const statusCode = res.statusCode ?? 0;
      const statusText = res.statusMessage ?? "";

      // Handle Redirects
      if ([301, 302, 303, 307, 308].includes(statusCode)) {
        const location = res.headers.location;
        if (!location) {
          return done(new Error("Redirect response missing Location header"));
        }
        const redirectUrl = new URL(location, url).toString();
        if (isPermittedRedirect(url, redirectUrl)) {
          try {
            const nextResult = await fetchUrlContent(redirectUrl, options?.signal, depth + 1);
            return done(null, nextResult);
          } catch (err) {
            return done(err instanceof Error ? err : new Error(String(err)));
          }
        }
        return done(null, {
          type: "redirect",
          originalUrl: url,
          redirectUrl,
          statusCode,
        });
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;

      res.on("data", (chunk: Buffer) => {
        totalBytes += chunk.length;
        if (totalBytes > MAX_CONTENT_BYTES) {
          req.destroy();
          done(new Error(`Response too large (${totalBytes} bytes, limit ${MAX_CONTENT_BYTES})`));
          return;
        }
        chunks.push(chunk);
      });

      res.on("end", () => {
        const buffer = Buffer.concat(chunks);
        const bytes = buffer.length;
        const contentType = (res.headers["content-type"] as string) ?? "";

        if (isBinaryContentType(contentType)) {
          return done(null, {
            type: "content",
            content: `[Binary content: ${contentType || "unknown"}, ${bytes} bytes — not rendered as text]`,
            contentType,
            status: statusCode,
            statusText,
            bytes,
            converted: false,
          });
        }

        const raw = buffer.toString("utf-8");
        let content = raw;
        let converted = false;
        if (contentType.includes("text/html")) {
          content = getTurndown().turndown(raw);
          converted = true;
        }

        done(null, {
          type: "content",
          content,
          contentType,
          status: statusCode,
          statusText,
          bytes,
          converted,
        });
      });

      res.on("error", (err) => {
        done(err);
      });
    });

    req.on("error", (err) => {
      done(err);
    });

    req.end();
  });
}

/**
 * Fetch a URL, following only permitted (same-host) redirects.
 * Resolves DNS once upfront, validates against SSRF rules, and connects
 * exclusively to the pre-resolved IP address via custom socket lookup.
 */
export async function fetchUrlContent(
  url: string,
  signal?: AbortSignal,
  depth = 0,
): Promise<FetchResult> {
  if (depth > MAX_REDIRECTS) {
    throw new Error(`Too many redirects (exceeded ${MAX_REDIRECTS})`);
  }

  // Pre-resolve and validate DNS records
  const validation = await validateFetchUrl(url);
  if (!validation.ok) {
    throw new Error(validation.reason);
  }

  return executePinnedRequest(url, (validation as UrlValidationSuccess).addresses, {
    signal,
    depth,
  });
}
