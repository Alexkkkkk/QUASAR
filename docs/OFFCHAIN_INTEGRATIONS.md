# QUASAR off-chain TON integrations

The TON documentation covers both on-chain contracts and the software that
operates around them. QUASAR keeps those responsibilities separate:

- `scripts/lib/ton_api.ts` is a read-only Toncenter v2 adapter.
- `ToncenterClient.getJettonWalletAddress()` always derives a wallet through
  the configured Jetton master.
- `ToncenterClient.verifyJettonWallet()` rejects a wallet unless its derived
  address, `owner` and `master` from `get_wallet_data` all match the requested
  values.
- `getTransactionsPage()` returns one bounded page and a cursor.
- `iterateTransactions()` follows that cursor for an explicitly bounded number
  of pages.

Example:

```ts
import { ToncenterClient } from './scripts/lib/ton_api.js';

const ton = new ToncenterClient({
  endpoint: 'https://testnet.toncenter.com/api/v2/jsonRPC',
  apiKey: process.env.TONCENTER_API_KEY
});

const wallet = await ton.verifyJettonWallet(
  process.env.QSR_MASTER!,
  process.env.USER_ADDRESS!
);
console.log(wallet.balance.toString());

for await (const page of ton.iterateTransactions(wallet.wallet, { maxPages: 3 })) {
  console.log(page.length);
}
```

The adapter does not send transactions, hold credentials, or replace an
independent indexer. It is deliberately suitable for pre-testnet reads and
verification.

### Indexed reads — API v3

`scripts/lib/ton_api_v3.ts` adds the indexed layer (`ToncenterV3Client`) beside
the v2 JSON-RPC client, without changing any v2 behaviour:

| Item | Value |
| --- | --- |
| Base URLs | `https://toncenter.com/api/v3` (mainnet), `https://testnet.toncenter.com/api/v3` (testnet) |
| Auth | `X-API-Key` header |
| Pagination | `limit` / `offset`, page size capped at 100 |
| Jettons | `jetton/masters`, `jetton/wallets`, `jetton/transfers` |
| Blockchain data | `masterchainInfo`, `addressInformation`, `accountStates`, `walletStates`, `transactions`, `messages`, `actions` |
| Get-methods | `runGetMethod`, `getJettonWalletAddress` |

`ToncenterV3Client.verifyJettonWallet()` derives the wallet through the
allowlisted master and then requires the indexer to report exactly one
`jetton/wallets` record whose `owner` and `jetton` both match the request. An
address the indexer does not confirm is rejected instead of trusted.

Paths, query parameter names and response fields come from the published TON
Index specification (`/api/v3/doc.json`, version 1.2.6) and the
[API v3 overview](https://docs.ton.org/api/v3/overview). The adapter only
reads: it does not sign, send or broadcast.

```ts
import { ToncenterV3Client } from './scripts/lib/ton_api_v3.js';

const indexed = new ToncenterV3Client({
  network: 'testnet',
  apiKey: process.env.TONCENTER_API_KEY
});

const wallet = await indexed.verifyJettonWallet(
  process.env.QSR_MASTER!,
  process.env.USER_ADDRESS!
);
console.log(wallet.balance.toString(), wallet.source);

for await (const page of indexed.iterateJettonTransfers(
  { ownerAddress: process.env.USER_ADDRESS!, limit: 50 },
  { maxPages: 3 }
)) {
  console.log(page.items.length, page.nextOffset);
}
```

## Deployment and TON Connect

The active Tolk generation intentionally has no deployment, signing or
broadcast script. `website/deployment.json` is ignored by Git, absent by
default, and keeps wallet controls disabled until a separately approved,
reviewed testnet rehearsal has produced a record. Before an authorized static
publication of such a record, run `npm run deployment:check` with
`DEPLOYMENT_FILE=website/deployment.json`; this validation does not authorize
or perform any network operation.

After a separately authorized Pages publication, run:

```bash
npm run tonconnect:smoke
```

The live smoke checks the manifest's JSON MIME type, exact dApp origin, icon,
terms and privacy URLs. It does not claim that a wallet is connected or that a
contract has been deployed.
## Off-chain AI oracle (xAI / Grok)

`scripts/ai_oracle.ts` is the only module that talks to an external language
model. It is read-only with respect to the chain: it never signs, sends or
broadcasts. The contracts keep an oracle address and consume a decision an
operator relays as an ordinary message.

| Item | Value |
| --- | --- |
| Endpoint | `https://api.x.ai/v1/chat/completions` |
| Auth | `Authorization: Bearer <XAI_API_KEY>` |
| Default model | `grok-4.7` |
| Key env vars | `XAI_API_KEY`, then `GROK_API_KEY` |
| Timeout | 30s default, overridable per call |
| Retries | 2 extra attempts on 408 / 429 / 5xx / network faults; never on 401 / 403 or timeout |

The decision contract is bounded: `action` must be one of `hold`, `buyback`,
`distribute`, `pause`; `riskScore` an integer 0..100; `confidence` a number
0..1; `rationale` a non-empty string of at most 500 characters. The reply is
validated in `parseOracleDecision()` before it reaches any operator script, so
an out-of-range model answer is rejected instead of relayed.

```bash
npm run oracle:smoke -- "reserve ratio is 4%, 24h outflow 12%"
```

### Deterministic risk-signal preflight

`scripts/oracle_signals.ts` adds a read-only statistical layer before model
inference. It computes EWMA return volatility, robust MAD-based outlier counts,
maximum price/liquidity drawdown, and cumulative outflow as a percentage of
starting liquidity. The risk score is the maximum of those normalized signals,
so a single severe signal cannot be averaged away.

The CLI accepts a normalized JSON window:

```json
{
  "observations": [
    {
      "timestampMs": 1800000000000,
      "priceUsd": 1.25,
      "liquidityUsd": 500000,
      "outflowUsd": 1200
    }
  ]
}
```

```bash
npm run oracle:smoke -- --observations risk-window.json "Assess current QUASAR risk"
npm run oracle:signals:test
```

Every sample must have an increasing timestamp, positive price/liquidity, and
non-negative outflow. Defaults require 24 samples, a latest sample no older
than five minutes, confidence of at least 0.7, and a risk score below 70 before
Grok is called. Stale, incomplete, or high-risk windows return `hold` locally
without an API call. When inference is allowed, the normalized statistics are
passed to Grok and the returned risk score cannot understate the deterministic
score. The signing command remains separate and is never invoked by this gate.

Thresholds are conservative starter heuristics, not trained/calibrated market
limits or financial advice. This repository does not currently define an
authoritative live DEX price/liquidity feed; callers must supply normalized
observations from a source they have verified. Do not use the output to automate
trading or contract parameter changes without calibration, a dedicated review,
and a separately approved data adapter.

The tests never touch the network because `fetch` is injectable:

```bash
npm run oracle:test
```

### Signed on-chain decisions (A-67)

The contract does not trust the address that relays an AI decision. It stores an
Ed25519 public key and verifies a signature over the exact decision payload, so
the relaying wallet can be a hot address with no privileges.

| Item | Value |
| --- | --- |
| Message | `AISignedDecision`, explicit opcode `0x7a1e5c01` |
| Signed cell | `domain(32) ‖ contractAddress(267) ‖ networkGlobalId(32) ‖ queryId(64) ‖ nonce(64) ‖ validUntil(32) ‖ action(8) ‖ value(16) ‖ payloadHash(256)` |
| Domain tag | `0x51a5c3d2` (`AI_DECISION_DOMAIN`) |
| Actions | `0` heartbeat, `1` setBurnShare (0..100), `2` pause (unpause needs `aiFullAutonomy`) |
| Replay guard | exact target contract address, TON `GLOBALID`, strictly increasing `nonce`, and `validUntil` expiry |
| Key management | `SetAiOracleKey` / `ClearAiOracleKey`, owner-only; no key ⇒ `No oracle key` |

```bash
npm run oracle:keygen -- --out ./oracle-private-key.json
export ORACLE_CONTRACT_ADDRESS='<exact QuasarMaster address>'
export ORACLE_NETWORK_GLOBAL_ID='-3' # mainnet: -239; testnet: -3
npm run oracle:sign -- setBurnShare 70 <next_nonce> 600
```

The keygen command requires an explicit new output path and creates the private
file with mode `0600`; do not commit it or paste its contents into chat, logs,
or CI. The signing command is local: it requires the exact target contract address and
the network's signed ConfigParam 19 / `GLOBALID`, prints a body for a
human-controlled relay, and does not submit a transaction. The address and
network ID are part of the signed preimage; omitting either fails closed. This
changes the signature preimage, not the `AiSignedDecision` message ABI or
contract storage layout. Signatures created with the previous preimage are
invalid and must not be relayed.

**Nonce handling is operationally significant.** Before signing, read the
current `get_ai_nonce()` value from the target Master and use a strictly
greater nonce. The CLI's fallback nonce is `1` for compatibility, not a safe
production default: after nonce 1 has been accepted, another signature using
nonce 1 is rejected on-chain with exit code 1230. Never reuse a nonce; coordinate
signers so concurrent operators cannot issue the same next nonce. The contract
stores the accepted nonce only after signature verification.

The default signing TTL is 600 seconds. The contract rejects both expired decisions
and decisions whose `validUntil` exceeds `blockchain.now() + 600` seconds. The
CLI enforces the same 1–600 second window before signing, so the off-chain and
on-chain policy boundaries match. `validUntil` remains a uint32 Unix timestamp;
the signed cell builder checks its wire range before signing.

The signed route is not the entire legacy AI surface. The legacy direct AI
receivers still authorize by configured sender address; do not infer that every
AI-related message is protected by Ed25519 merely because `AISignedDecision`
is. Review and restrict those legacy paths separately before enabling any
autonomous operation.

The signing side lives in `scripts/ai_oracle.ts`
(`buildSignedDecisionCell` / `signOracleDecision`), and both halves of the wire
format are pinned by `tests/ai_oracle_signed.test.ts` — a field reordering on
either side fails the suite instead of failing in production.


## Unified QUASAR AI control plane

The AI control plane is a deliberately split trust pipeline; model inference is
never executed inside TVM:

1. **Telemetry and evidence** — TON API v3 / Streaming events and protocol
   getters provide chain observations. Inputs are timestamped and freshness
   checked; indexer output is treated as data, not as an authority.
2. **Deterministic risk preflight** — `scripts/oracle_signals.ts` computes
   bounded volatility, robust outliers, drawdown and outflow signals. Missing,
   stale, incomplete or high-risk observations fail closed to `hold`.
3. **AI inference** — `scripts/ai_oracle.ts` asks the configured provider for
   a constrained JSON assessment. The model cannot produce arbitrary contract
   calls or transaction payloads.
4. **Policy and signature** — the off-chain signer creates a domain-separated
   Ed25519 decision. The signer limits TTL to 600 seconds; the contract checks
   AI mode, configured public key, expiry, nonce monotonicity and signature.
5. **On-chain deterministic guard** — `QuasarMaster` only accepts the fixed
   action enum: heartbeat, bounded burn-share update, and emergency pause.
   Unpause remains gated by owner-granted full autonomy. The contract never
   parses natural language or runs model code.
6. **Governance and observability** — contract state, action logs and emitted
   events are read back by the indexer and shown in the Mini App. A displayed
   recommendation is not an executed action; execution is confirmed only by
   chain state and finalized trace.

The following remain outside AI authority: wallet custody and private keys,
arbitrary TON/Jetton transfers, minting or supply changes through the signed
lane, owner/guardian changes, arbitrary code upgrades, and timelock bypass.
A model output is advisory until deterministic preflight, signature and
on-chain policy checks all pass.

The older address-authorized AI message family remains a separate compatibility
surface. It is not made Ed25519-only by the signed-decision guard; keep its
oracle address owner-managed and review each legacy receiver independently
before enabling broad autonomy. This distinction prevents the Mini App or
operator documentation from overstating the security boundary.
