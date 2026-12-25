# Telegram update idempotency — design and limits

## Implemented in this change

- All non-API Telegram webhook POST requests are routed through one named Cloudflare Durable Object.
- The object atomically claims each integer Telegram update_id in SQLite-backed Durable Object storage.
- A completed receipt is acknowledged with HTTP 200 without re-running the handler.
- A concurrent duplicate receives HTTP 503 with Retry-After, allowing Telegram to retry later.
- A failed handler releases its claim and returns HTTP 500.
- Completed receipts are retained for seven days and pruned by the Durable Object alarm.
- An abandoned processing claim can be reclaimed after a ten-minute lease.

## Delivery guarantee

This is deduplication of completed update IDs with at-least-once retry semantics, not exactly-once execution of arbitrary external effects.

There is an unavoidable failure window when the Worker successfully performs an external Telegram API operation and crashes before persisting the completed receipt. Telegram may redeliver the update and the operation may run again. A ten-minute lease can also expire while an unusually long handler is still running. The current design does not claim to eliminate these cases.

The coordinator does not make Cloudflare KV read-modify-write counters atomic. track() and general KV increments remain best-effort under concurrent updates. Telegram Stars payment records retain their separate charge-ID keying.

## Runtime validation

The CI job `Worker Durable Object (local SQLite)` runs `worker/test-durable-object-local.sh` with Wrangler local workerd. It exercises the actual Worker entrypoint, applies the configured SQLite Durable Object migration in the local runtime, resolves `TELEGRAM_UPDATES`, checks invalid update IDs, completed duplicates, and concurrent duplicate delivery. It uses a temporary local webhook secret and sends no Telegram or TON requests. This is stronger than the in-memory storage unit tests, but it is not a deployment to Cloudflare's hosted runtime.

## Operational requirements before rollout

1. Deploy the new Worker entrypoint and Durable Object SQLite migration in a non-production/test environment first.
2. Confirm Wrangler applies migration v1 and the binding resolves.
3. Exercise concurrent duplicate, completed duplicate, handler failure/retry, and alarm retention tests.
4. Verify webhook health and pending updates in Telegram/Worker monitoring.
5. Only then consider production rollout. This PR does not deploy, change the live webhook, or alter remote state.
