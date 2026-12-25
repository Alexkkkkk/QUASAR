# TON realtime event hub (Cloudflare Durable Objects)

This Worker bridges the TON Center Streaming API v2 into the Mini App. It keeps the upstream API key server-side, broadcasts events to connected Mini App clients, persists a bounded recent-event buffer, and uses TON Center API v3 to backfill recent history after a stream reconnect.

## Data flow

1. Mini App opens `/ws?address=<friendly-ton-address>`.
2. The Worker routes the connection to a Durable Object keyed by the wallet address.
3. The Durable Object subscribes to the TON testnet Streaming API v2 for the wallet plus the configured QUASAR contracts.
4. It receives transactions, actions, account state changes, Jetton state changes, and trace invalidations at `confirmed` finality.
5. Recent indexed transactions/actions are fetched from TON API v3 on connection to recover a bounded history window.
6. Events are deduplicated in a Durable Object storage buffer and broadcast to Mini App clients. Balance snapshots continue to refresh through the existing read-only Pages API.

Streaming notifications are not a substitute for a complete archive. The Streaming API does not replay missed events; API v3 backfill is therefore performed after connection/reconnection. The UI distinguishes `confirmed` from `finalized`, and speculative `pending` events are not shown. A confirmed trace may still be rolled back; finalized data is the settled state. See the official [TON Streaming API overview](https://docs.ton.org/api/streaming/overview), [WebSocket protocol](https://docs.ton.org/api/streaming/wss), [notification schemas](https://docs.ton.org/api/streaming/reference), and [API v3 overview](https://docs.ton.org/api/v3/overview).

## Worker configuration

Public addresses are configured in `wrangler.realtime.toml` as `MONITORED_ADDRESSES`. The wallet address is added dynamically from the Mini App connection.

The Worker requires a TON Center API key with access to Streaming API v2 and API v3. Store it as a Worker secret, never in `[vars]`, the frontend build environment, source control, or logs:

```sh
cd telegram-mini-app
npx wrangler@4 secret put TONCENTER_API_KEY --config wrangler.realtime.toml
```

Then deploy the Worker:

```sh
npx wrangler@4 deploy --config wrangler.realtime.toml
```

The existing `UPSTREAM_BALANCES_URL` points to the Pages balance API. Override it only for an explicitly configured staging/preview environment.

## Client integration

After the Worker is deployed and its WebSocket hostname is known, set this Cloudflare Pages build variable for the Mini App:

```text
VITE_REALTIME_WS_URL=wss://<worker-host>
```

The client shares one socket per wallet-address store, validates event envelopes, deduplicates events, handles trace invalidation, reconnects with bounded backoff, and retains HTTP balance polling as a fallback.

## Event semantics

- `transactions`: transaction objects grouped by trace.
- `actions`: TON Center's decoded action classifications. Actions are indexer interpretations, not independent on-chain records.
- `account_state_change`: confirmed/finalized account state changes.
- `jettons_change`: confirmed/finalized Jetton wallet changes.
- `trace_invalidated`: removes the earlier non-final trace snapshot with the same normalized external message hash.
- `feed_status`: connection state, not a blockchain event.
- `snapshot`: current read-only balance snapshot, separate from transaction history.

The UI never treats an outbound message or an unfinalized action as proof of successful settlement. For audit-grade completeness, retain a durable cursor/backfill process or use TON Center Webhook API v1 with signed finalized batches; the current reconnect backfill is intentionally bounded to the latest 20 indexed rows per monitored account and event type.

## Security and operations

- Testnet only: the upstream URL is `wss://testnet.toncenter.com/api/streaming/v2/ws`; backfill uses `https://testnet.toncenter.com/api/v3`.
- No wallet signing, transfers, seed phrases, or private keys are introduced.
- Do not enable a mainnet endpoint by changing the URL without a separate security and product review.
- Keep `TONCENTER_API_KEY` in Cloudflare Worker Secrets. It is separate from any Pages Function secret of the same name.
- Keep `VITE_REALTIME_WS_URL` public; it contains only the Worker hostname, never credentials.
- The Worker only opens the upstream stream while Mini App clients are connected and uses Durable Object alarms for keepalive and balance refresh.
