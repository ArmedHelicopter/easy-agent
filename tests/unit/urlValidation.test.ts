import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { validateFetchUrl, isPrivateIPv4, isPrivateIPv6 } from "../../src/tools/webFetch/urlValidation.js";

describe("TOOLS-02: WebFetch SSRF & Pre-fetch DNS IP Validation", () => {
  describe("Direct IPv4 Private & Reserved Address Blocking", () => {
    it("blocks RFC 1918 private IPv4 addresses (10/8, 172.16/12, 192.168/16)", async () => {
      assert.equal((await validateFetchUrl("http://10.0.0.1/")).ok, false);
      assert.equal((await validateFetchUrl("http://10.255.255.254/secret")).ok, false);
      assert.equal((await validateFetchUrl("http://172.16.0.1/")).ok, false);
      assert.equal((await validateFetchUrl("http://172.24.10.5/api")).ok, false);
      assert.equal((await validateFetchUrl("http://172.31.255.255/")).ok, false);
      assert.equal((await validateFetchUrl("http://192.168.0.1/")).ok, false);
      assert.equal((await validateFetchUrl("http://192.168.1.100/admin")).ok, false);
    });

    it("blocks loopback (127.0.0.0/8) addresses", async () => {
      assert.equal((await validateFetchUrl("http://127.0.0.1/")).ok, false);
      assert.equal((await validateFetchUrl("http://127.0.0.1:8080/")).ok, false);
      assert.equal((await validateFetchUrl("http://127.1.2.3/")).ok, false);
    });

    it("blocks link-local & cloud metadata (169.254.0.0/16) addresses", async () => {
      assert.equal(
        (await validateFetchUrl("http://169.254.169.254/latest/meta-data/")).ok,
        false,
      );
      assert.equal((await validateFetchUrl("http://169.254.1.1/")).ok, false);
    });

    it("blocks broadcast, multicast, carrier-grade NAT, and reserved ranges", async () => {
      assert.equal((await validateFetchUrl("http://0.0.0.0/")).ok, false);
      assert.equal((await validateFetchUrl("http://100.64.0.1/")).ok, false);
      assert.equal((await validateFetchUrl("http://100.127.255.255/")).ok, false);
      assert.equal((await validateFetchUrl("http://224.0.0.1/")).ok, false);
      assert.equal((await validateFetchUrl("http://240.0.0.1/")).ok, false);
      assert.equal((await validateFetchUrl("http://255.255.255.255/")).ok, false);
    });
  });

  describe("Direct IPv6 Private, Link-Local & Mapped Address Blocking", () => {
    it("blocks IPv6 loopback (::1) and unspecified (::)", async () => {
      assert.equal((await validateFetchUrl("http://[::1]/")).ok, false);
      assert.equal((await validateFetchUrl("http://[::]/")).ok, false);
    });

    it("blocks IPv6 link-local addresses (fe80::/10)", async () => {
      assert.equal((await validateFetchUrl("http://[fe80::1]/")).ok, false);
      assert.equal((await validateFetchUrl("http://[fe80::1ff:fe23:4567]/")).ok, false);
      assert.equal((await validateFetchUrl("http://[feb0::1]/")).ok, false);
    });

    it("blocks IPv6 unique-local addresses (fc00::/7)", async () => {
      assert.equal((await validateFetchUrl("http://[fc00::1]/")).ok, false);
      assert.equal((await validateFetchUrl("http://[fd00::1]/")).ok, false);
      assert.equal((await validateFetchUrl("http://[fd12:3456:789a::1]/")).ok, false);
    });

    it("blocks IPv6 multicast addresses (ff00::/8)", async () => {
      assert.equal((await validateFetchUrl("http://[ff02::1]/")).ok, false);
      assert.equal((await validateFetchUrl("http://[ff05::2]/")).ok, false);
    });

    it("blocks IPv4-mapped IPv6 addresses (::ffff:127.0.0.1 etc.)", async () => {
      assert.equal((await validateFetchUrl("http://[::ffff:127.0.0.1]/")).ok, false);
      assert.equal((await validateFetchUrl("http://[::ffff:10.0.0.1]/")).ok, false);
      assert.equal((await validateFetchUrl("http://[::ffff:169.254.169.254]/")).ok, false);
      assert.equal((await validateFetchUrl("http://[::ffff:192.168.1.1]/")).ok, false);
      assert.equal((await validateFetchUrl("http://[0000:0000:0000:0000:0000:ffff:127.0.0.1]/")).ok, false);
      assert.equal((await validateFetchUrl("http://[0:0:0:0:0:ffff:7f00:1]/")).ok, false);
    });

    it("blocks NAT64 and 6to4 IPv6 translation addresses (DEF-06)", async () => {
      assert.equal((await validateFetchUrl("http://[64:ff9b::127.0.0.1]/")).ok, false);
      assert.equal((await validateFetchUrl("http://[64:ff9b::169.254.169.254]/")).ok, false);
      assert.equal((await validateFetchUrl("http://[64:ff9b::10.0.0.1]/")).ok, false);
      assert.equal((await validateFetchUrl("http://[2002:7f00:0001::]/")).ok, false);
      assert.equal((await validateFetchUrl("http://[2002:a9fe:a9fe::]/")).ok, false);
      assert.equal((await validateFetchUrl("http://[2002:0a00:0001::]/")).ok, false);
    });
  });

  describe("Domain & Protocol Security Validation", () => {
    it("blocks internal and local domain patterns", async () => {
      assert.equal((await validateFetchUrl("http://localhost/")).ok, false);
      assert.equal((await validateFetchUrl("http://localhost:3000/")).ok, false);
      assert.equal((await validateFetchUrl("http://app.localhost/")).ok, false);
      assert.equal((await validateFetchUrl("http://printer.local/")).ok, false);
      assert.equal((await validateFetchUrl("http://metadata.google.internal/")).ok, false);
      assert.equal((await validateFetchUrl("http://nas.lan/")).ok, false);
    });

    it("rejects non-http(s) protocols", async () => {
      assert.equal((await validateFetchUrl("ftp://example.com/file")).ok, false);
      assert.equal((await validateFetchUrl("file:///etc/passwd")).ok, false);
      assert.equal((await validateFetchUrl("gopher://example.com/")).ok, false);
      assert.equal((await validateFetchUrl("javascript:alert(1)")).ok, false);
    });

    it("rejects URLs with embedded credentials", async () => {
      assert.equal((await validateFetchUrl("https://admin:secret@example.com/")).ok, false);
      assert.equal((await validateFetchUrl("https://user@example.com/")).ok, false);
    });

    it("rejects single-label and invalid hostnames", async () => {
      assert.equal((await validateFetchUrl("http://singlelabel/")).ok, false);
      assert.equal((await validateFetchUrl("")).ok, false);
      assert.equal((await validateFetchUrl("https://" + "a".repeat(2005))).ok, false);
    });

    it("rejects unresolvable domain names", async () => {
      const res = await validateFetchUrl(
        "https://this-domain-definitely-does-not-exist-9988776655.invalid/",
      );
      assert.equal(res.ok, false);
    });

    it("allows valid public IP literals and public domain names", async () => {
      assert.equal((await validateFetchUrl("https://8.8.8.8/")).ok, true);
      assert.equal((await validateFetchUrl("https://1.1.1.1/dns-query")).ok, true);
      assert.equal((await validateFetchUrl("https://example.com/docs")).ok, true);
      assert.equal((await validateFetchUrl("http://react.dev/learn")).ok, true);
    });
  });

  describe("IP Predicate Unit Invariants", () => {
    it("isPrivateIPv4 returns true for private ranges and false for public IPs", () => {
      assert.equal(isPrivateIPv4("10.0.0.1"), true);
      assert.equal(isPrivateIPv4("127.0.0.1"), true);
      assert.equal(isPrivateIPv4("169.254.169.254"), true);
      assert.equal(isPrivateIPv4("172.16.0.1"), true);
      assert.equal(isPrivateIPv4("192.168.1.1"), true);
      assert.equal(isPrivateIPv4("8.8.8.8"), false);
      assert.equal(isPrivateIPv4("1.1.1.1"), false);
      assert.equal(isPrivateIPv4("93.184.216.34"), false);
      assert.equal(isPrivateIPv4("invalid.ip"), true);
    });

    it("isPrivateIPv6 returns true for private/loopback/link-local and false for public IPs", () => {
      assert.equal(isPrivateIPv6("::1"), true);
      assert.equal(isPrivateIPv6("::"), true);
      assert.equal(isPrivateIPv6("fe80::1"), true);
      assert.equal(isPrivateIPv6("fc00::1"), true);
      assert.equal(isPrivateIPv6("fd00::1"), true);
      assert.equal(isPrivateIPv6("ff02::1"), true);
      assert.equal(isPrivateIPv6("::ffff:127.0.0.1"), true);
      assert.equal(isPrivateIPv6("2606:4700:4700::1111"), false);
      assert.equal(isPrivateIPv6("2001:4860:4860::8888"), false);
    });
  });
});
