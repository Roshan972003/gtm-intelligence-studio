import { describe, expect, it } from "vitest";
import { canonicalizeUrl, isBlockedIp, parseV6, sameSite, validateUrl } from "@/lib/research/url";

describe("isBlockedIp", () => {
  it.each(["127.0.0.1", "127.255.255.254", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1", "192.0.2.5", "203.0.113.9"])("blocks IPv4 %s", (ip) => expect(isBlockedIp(ip)).toBe(true));
  it.each(["8.8.8.8", "93.184.216.34", "1.1.1.1", "172.15.0.1", "172.32.0.1", "11.0.0.1", "100.63.255.255"])("allows public IPv4 %s", (ip) => expect(isBlockedIp(ip)).toBe(false));
  it.each(["::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:169.254.169.254", "64:ff9b::7f00:1", "2002:7f00:1::", "2001:db8::1", "::127.0.0.1", "fe80::1%eth0"])("blocks IPv6 %s", (ip) => expect(isBlockedIp(ip)).toBe(true));
  it.each(["2606:4700:4700::1111", "2001:4860:4860::8888", "::ffff:8.8.8.8"])("allows public IPv6 %s", (ip) => expect(isBlockedIp(ip)).toBe(false));
  it("blocks garbage", () => { for (const x of ["", "abc", "999.1.1.1", "1.2.3"]) expect(isBlockedIp(x)).toBe(true); });
  it("parses IPv6 forms", () => { expect(parseV6("::1")).toEqual([0, 0, 0, 0, 0, 0, 0, 1]); expect(parseV6("::ffff:1.2.3.4")).toEqual([0, 0, 0, 0, 0, 0xffff, 0x102, 0x304]); });
});

describe("validateUrl", () => {
  it.each(["http://localhost/", "https://localhost:443/x", "http://127.0.0.1/", "http://[::1]/", "http://2130706433/", "http://0x7f.0.0.1/", "http://0177.0.0.1/", "http://169.254.169.254/latest/meta-data/", "http://metadata.google.internal/", "http://foo.internal/", "http://printer.local/", "http://intranet/", "http://10.0.0.5/", "http://[::ffff:10.0.0.1]/", "http://192.168.0.1:80/"])("blocks %s", (u) => expect(validateUrl(u).ok).toBe(false));
  it("rejects non-http schemes, credentials and odd ports", () => {
    for (const u of ["file:///etc/passwd", "ftp://example.com/", "gopher://example.com/", "javascript:alert(1)", "data:text/html,x"]) expect(validateUrl(u)).toMatchObject({ ok: false });
    expect(validateUrl("https://user:pw@example.com/")).toMatchObject({ ok: false, reason: "credentials" });
    expect(validateUrl("https://example.com:8080/")).toMatchObject({ ok: false, reason: "port" });
    expect(validateUrl("http://example.com:22/")).toMatchObject({ ok: false, reason: "port" });
  });
  it("rejects whitespace/control characters and overlong input", () => {
    expect(validateUrl("https://exa mple.com").ok).toBe(false); expect(validateUrl("https://example.com/\u0000").ok).toBe(false); expect(validateUrl(`https://example.com/${"a".repeat(3000)}`).ok).toBe(false);
  });
  it("accepts public URLs and bare domains", () => {
    expect(validateUrl("https://www.Example.com/About?utm_source=x")).toMatchObject({ ok: true, host: "www.example.com" });
    expect(validateUrl("example.com")).toMatchObject({ ok: true, canonical: "https://example.com" });
    expect(validateUrl("http://93.184.216.34/")).toMatchObject({ ok: true });
  });
});

describe("canonicalizeUrl", () => {
  it("normalises equivalent URLs to one key", () => {
    const k = canonicalizeUrl("https://example.com/about");
    for (const u of ["http://www.example.com/about/", "https://EXAMPLE.com/about#team", "https://example.com//about?utm_campaign=a&fbclid=b", "https://example.com:443/about"]) expect(canonicalizeUrl(u)).toBe(k);
    expect(canonicalizeUrl("https://example.com/p?b=2&a=1")).toBe("https://example.com/p?a=1&b=2");
    expect(canonicalizeUrl("https://example.com/p?id=1")).not.toBe(canonicalizeUrl("https://example.com/p?id=2"));
  });
  it("sameSite ignores www only", () => { expect(sameSite("www.a.com", "a.com")).toBe(true); expect(sameSite("blog.a.com", "a.com")).toBe(false); expect(sameSite("a.com.evil.com", "a.com")).toBe(false); });
});
