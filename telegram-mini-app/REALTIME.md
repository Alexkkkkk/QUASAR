# Realtime balance hub (Cloudflare Durable Objects)

This is the server-side realtime transport for the Telegram Mini App. It is intentionally deployed as a separate Worker so the existing Cloudflare Pages deployment remains unchanged until the Worker is configured and verified.

## Endpoints

- `GET /ws?address=<raw-ton-address>` — WebSocket stream. The first message is a cached snapshot (when available), followed by refreshed snapshots and error events.
- `GET /snapshot?address=<raw-ton-address>` — last persisted snapshot for the address.

The Worker validates addresses, uses one Durable Object per address (and one shared public object), persists the last snapshot, coalesces refreshes within a short freshness window, and broadcasts updates to connected clients. Durable Object alarms poll the existing read-only TON testnet Pages API every 30 seconds while clients are connected. No wallet signing, seed phrase, or transaction endpoints are introduced.

## Deploy

From `telegram-mini-app/`:

```sh
npx wrangler@4 deploy --config wrangler.realtime.toml
```

The default upstream points to the current Pages production API. Override `UPSTREAM_BALANCES_URL` for staging/preview environments with a Wrangler environment variable before deploying. No API key is embedded in this Worker; the upstream Pages Function retains responsibility for TONCENTER_API_KEY.

## Client integration

The Mini App shared balance store supports an optional WebSocket transport. Set `VITE_REALTIME_WS_URL=wss://<worker-host>` in the Pages build environment after the Worker is deployed. The client connects to `/ws?address=<address>`, shares one socket per wallet-address store, reconnects with bounded backoff, and continues the existing HTTP polling path as a fallback when the variable is absent or the socket disconnects.

Connect to `wss://<worker-host>/ws?address=<address>` and handle JSON messages:

- `{ "type": "snapshot", "data": { "balances": {}, "fetchedAt": "..." } }`
- `{ "type": "error", "error": "..." }`
- `{ "type": "status", "status": "connecting" }`

Keep the existing HTTP polling path as a fallback until the Worker is deployed, smoke-tested, and its hostname is configured in the Pages app. WebSocket transport does not make TON data instantaneous: the Worker still polls the upstream TON testnet API at a controlled interval.
