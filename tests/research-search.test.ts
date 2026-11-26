import { describe, expect, it } from "vitest";
import { braveSearchProvider, nullSearchProvider } from "@/lib/research/search";

describe("optional search provider interface", () => {
  it("null provider finds nothing (no pretence of internet-wide research)", async () => { expect(await nullSearchProvider.search("anything")).toEqual([]); });
  it("brave adapter sends the key as a header, validates every result URL (drops private/unsafe), caps counts", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const f: typeof fetch = async (u, init) => { seen = { url: String(u), init: init! }; return new Response(JSON.stringify({ web: { results: [{ url: "https://example.com/a", title: "A", description: "d" }, { url: "http://169.254.169.254/", title: "meta" }, { url: "file:///etc/passwd", title: "f" }, { url: "https://example.org/b", title: "B" }] } })); };
    const r = await braveSearchProvider("KEY123", f).search("acme marketing", { count: 50 });
    expect(r.map((x) => x.url)).toEqual(["https://example.com/a", "https://example.org/b"]); expect(seen!.url).not.toContain("KEY123"); expect((seen!.init.headers as Record<string, string>)["x-subscription-token"]).toBe("KEY123"); expect(seen!.url).toContain("count=10");
    await expect(braveSearchProvider("k", async () => new Response("", { status: 429 })).search("x")).rejects.toThrow(/429/);
  });
});
