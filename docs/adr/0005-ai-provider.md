# 0005 – AI provider abstraction
**Status:** accepted · 2026-11-26
`AiProvider.complete()` returns raw text + token counts; `runStructured()` adds JSON parsing, Zod validation, timeout, retry with backoff (retryable errors only), in-memory cache keyed by provider+model+prompt version+inputs, token/cost accounting and logging. Only `mock` is implemented; `getProvider("gemini")` throws `not_configured`. Phase 4 adds Gemini, moves cache/log to `api_cache`/`ai_request_logs`, and adds rate limiting. Agents are logical responsibilities; combine them into one call where reliable.
