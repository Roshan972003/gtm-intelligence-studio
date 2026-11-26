# 0010 – Hardened website fetcher
**Status:** accepted · 2026-11-26
All decisions are in `src/lib/research/url.ts` (pure) and `src/server/research/safe-fetch.ts`.
- **Intake:** http/https only, default ports only, no credentials, no control characters, hostnames must be public DNS names (blocks `localhost`, `.internal/.local`, single-label names, decimal/hex/octal IPv4 forms via WHATWG URL normalisation) or public IPs.
- **IP policy:** every resolved address (A and AAAA) must be public unicast. Blocks RFC1918, loopback, link-local (incl. 169.254.169.254 cloud metadata), CGNAT, documentation/benchmark ranges, multicast/reserved, IPv6 ULA/link-local/multicast, IPv4-mapped/compatible, NAT64 and 6to4 embedded addresses. **A mixed public/private answer is refused** (rebinding signature).
- **DNS rebinding:** the resolved, validated address is *pinned* – the socket connects to that exact IP (custom `lookup`) with SNI/Host of the original name, so a second DNS answer can never be used. Redirects are followed manually; **every hop is re-validated and re-resolved**.
- **Limits:** redirect hops, raw bytes (also from `Content-Length`), **decompressed** bytes (zlib `maxOutputLength`), timeout, content-type allow-list (html/xhtml/plain). Gzip-bomb tested on real loopback sockets.
- **Politeness:** robots.txt (RFC 9309 matching; 5xx/timeout ⇒ deny, 404 ⇒ allow; Crawl-delay honoured up to a cap), configurable user agent, per-domain interval + per-domain and global concurrency limits.
- **Content:** HTML is parsed, never executed; scripts/styles/nav/footer/forms/consent banners dropped; text only is stored and shown (never rendered as HTML).
- **Fixtures:** `GTM_RESEARCH_FIXTURES=<dir>` swaps only the *transport* (and DNS) for on-disk sites so tests/offline demos run the same policy code; it is ignored when `GTM_DEPLOYMENT=production`.
- **Limit of this design:** an attacker-controlled public site can still serve misleading *content*; that is handled by verification, confidence caps and human verification, not by the fetcher.
