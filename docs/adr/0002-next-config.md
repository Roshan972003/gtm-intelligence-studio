# 0002 – Disable `cacheComponents` and `partialPrefetching`
**Status:** accepted · 2026-11-26
The scaffold enabled both. Our pages read per-request local state, so they are `force-dynamic`; with cache components on, every request-time read would need Suspense plumbing for no Phase 1 benefit. Revisit when the data layer moves to Neon and pages can use `"use cache"` selectively.
