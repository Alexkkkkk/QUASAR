const ADDRESS_PATTERN = /^[A-Za-z0-9_-]{48}$/;
const POLL_INTERVAL_MS = 30_000;
const STREAM_PING_INTERVAL_MS = 15_000;
const MAX_EVENTS = 60;
const STREAM_URL = "https://testnet.toncenter.com/api/streaming/v2/ws";

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function uniqueAddresses(address, env) {
  const configured = (env.MONITORED_ADDRESSES || "").split(",").map((value) => value.trim()).filter(Boolean);
  return [...new Set([address, ...configured].filter(Boolean))].filter((value) => ADDRESS_PATTERN.test(value));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/ws" && url.pathname !== "/snapshot") return json({ error: "Not found" }, 404);
    if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
    const address = url.searchParams.get("address") || "";
    if (address && !ADDRESS_PATTERN.test(address)) return json({ error: "Invalid TON address" }, 400);
    if (!env.BALANCE_HUB) return json({ error: "Balance hub is not configured" }, 503);
    const id = env.BALANCE_HUB.idFromName(address || "__public__");
    return env.BALANCE_HUB.get(id).fetch(new Request(`https://balance-hub.internal${url.pathname}${url.search}`, request));
  },
};

export class BalanceHub {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.refreshPromise = null;
    this.upstream = null;
    this.upstreamConnecting = null;
    this.lastStreamError = null;
    this.eventWriteQueue = Promise.resolve();
  }

  async fetch(request) {
    const url = new URL(request.url);
    const address = url.searchParams.get("address") || "";
    if (address && !ADDRESS_PATTERN.test(address)) return json({ error: "Invalid TON address" }, 400);

    if (url.pathname === "/snapshot") {
      const snapshot = await this.ctx.storage.get("snapshot");
      if (!snapshot) return json({ error: "Snapshot not available yet" }, 503);
      return json(snapshot);
    }
    if (url.pathname !== "/ws") return json({ error: "Not found" }, 404);
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return json({ error: "WebSocket upgrade required" }, 426);

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ address });

    const snapshot = await this.ctx.storage.get("snapshot");
    if (snapshot) server.send(JSON.stringify({ type: "snapshot", data: snapshot }));
    const events = await this.ctx.storage.get("events") || [];
    server.send(JSON.stringify({ type: "event_snapshot", events }));
    server.send(JSON.stringify({ type: "feed_status", status: this.env.TONCENTER_API_KEY ? "connecting" : "not_configured" }));

    await this.refresh(address);
    await this.ensureUpstream(address);
    await this.scheduleNextAlarm();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket, message) {
    if (message === "refresh") {
      const attachment = socket.deserializeAttachment() || {};
      await this.refresh(attachment.address || "");
    }
  }

  async webSocketClose() {
    if (this.ctx.getWebSockets().length === 0) {
      await this.ctx.storage.deleteAlarm();
      this.closeUpstream();
    }
  }

  async webSocketError() {
    if (this.ctx.getWebSockets().length === 0) {
      await this.ctx.storage.deleteAlarm();
      this.closeUpstream();
    }
  }

  async alarm() {
    const sockets = this.ctx.getWebSockets();
    if (sockets.length === 0) {
      this.closeUpstream();
      return;
    }

    const attachments = sockets.map((socket) => socket.deserializeAttachment() || {});
    const addresses = [...new Set(attachments.map((item) => item.address || ""))];
    for (const address of addresses) await this.refresh(address);
    await this.ensureUpstream(addresses[0] || "");
    if (this.upstream?.readyState === WebSocket.OPEN) {
      try { this.upstream.send(JSON.stringify({ operation: "ping", id: `ping-${Date.now()}` })); } catch { this.closeUpstream(); }
    }
    await this.scheduleNextAlarm();
  }

  async ensureUpstream(address) {
    if (this.upstream?.readyState === WebSocket.OPEN || this.upstreamConnecting || !this.env.TONCENTER_API_KEY) return;
    this.upstreamConnecting = (async () => {
      try {
        const response = await fetch(STREAM_URL, {
          headers: { Upgrade: "websocket", "X-API-Key": this.env.TONCENTER_API_KEY },
        });
        if (response.status !== 101 || !response.webSocket) {
          throw new Error(`TON Streaming API WebSocket handshake failed (HTTP ${response.status})`);
        }
        const socket = response.webSocket;
        socket.accept();
        this.upstream = socket;
        const addresses = uniqueAddresses(address, this.env);
        socket.send(JSON.stringify({
          operation: "subscribe",
          types: ["transactions", "actions", "account_state_change", "jettons_change", "trace_invalidated"],
          addresses,
          min_finality: "confirmed",
          include_address_book: true,
          include_metadata: true,
          id: "quasar-mini-app",
        }));
        this.broadcast({ type: "feed_status", status: "connected", monitored: addresses.length });
        void this.backfillHistory(addresses);
        socket.addEventListener("message", (event) => this.handleUpstreamMessage(event.data));
        socket.addEventListener("close", () => {
          if (this.upstream === socket) this.upstream = null;
          this.broadcast({ type: "feed_status", status: "reconnecting" });
        });
        socket.addEventListener("error", () => {
          this.lastStreamError = "TON Streaming API connection error";
          this.broadcast({ type: "feed_status", status: "error", error: this.lastStreamError });
          try { socket.close(); } catch { /* Ignore close races. */ }
        });
      } catch (error) {
        this.lastStreamError = error instanceof Error ? error.message : "TON stream connection failed";
        this.broadcast({ type: "feed_status", status: "error", error: this.lastStreamError });
      } finally {
        this.upstreamConnecting = null;
      }
    })();
    await this.upstreamConnecting;
  }

  async backfillHistory(addresses) {
    const headers = { Accept: "application/json", "X-API-Key": this.env.TONCENTER_API_KEY };
    for (const address of addresses) {
      const backfillKey = `backfill:${address}`;
      const lastBackfill = await this.ctx.storage.get(backfillKey);
      if (typeof lastBackfill === "number" && Date.now() - lastBackfill < 60_000) continue;

      for (const kind of ["transactions", "actions"]) {
        try {
          const url = new URL(`https://testnet.toncenter.com/api/v3/${kind}`);
          url.searchParams.set("account", address);
          url.searchParams.set("limit", "20");
          url.searchParams.set("sort", "desc");
          const response = await fetch(url, { headers, cf: { cacheTtl: 0, cacheEverything: false } });
          if (!response.ok) throw new Error(`TON API v3 ${kind}: HTTP ${response.status}`);
          const payload = await response.json();
          const rows = payload?.[kind];
          if (!Array.isArray(rows)) throw new Error(`TON API v3 ${kind}: invalid response`);

          const grouped = new Map();
          for (const row of rows) {
            const hash = row?.hash || row?.transaction_hash || row?.action_id || row?.trace_id;
            if (typeof hash !== "string") continue;
            const traceKey = row.trace_external_hash_norm || row.trace_id || hash;
            let event = grouped.get(traceKey);
            if (!event) {
              event = kind === "transactions"
                ? {
                    type: "transactions", finality: "finalized",
                    trace_external_hash_norm: row.trace_external_hash_norm,
                    transactions: [], event_id: `transactions:${traceKey}`,
                    source: "api_v3_backfill", received_at: new Date().toISOString(),
                  }
                : {
                    type: "actions", finality: "finalized",
                    trace_external_hash_norm: row.trace_external_hash_norm || row.trace_id,
                    actions: [], event_id: `actions:${traceKey}`,
                    source: "api_v3_backfill", received_at: new Date().toISOString(),
                  };
              grouped.set(traceKey, event);
            }
            if (kind === "transactions") event.transactions.push(row);
            else event.actions.push(row);
          }
          for (const event of grouped.values()) await this.persistAndBroadcast(event);
        } catch (error) {
          this.broadcast({
            type: "feed_status",
            status: "connected",
            warning: error instanceof Error ? error.message : `Unable to backfill ${kind}`,
          });
        }
      }
      await this.ctx.storage.put(backfillKey, Date.now());
    }
  }

  handleUpstreamMessage(raw) {
    try {
      const message = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
      if (message?.type === "subscribed") {
        this.broadcast({ type: "feed_status", status: "connected" });
        return;
      }
      const allowed = ["transactions", "actions", "account_state_change", "jettons_change", "trace_invalidated"];
      if (!allowed.includes(message?.type)) return;
      const eventId = message.trace_external_hash_norm
        ? `${message.type}:${message.trace_external_hash_norm}`
        : `${message.type}:${message.account || message.jetton?.address || ""}:${message.state?.hash || message.jetton?.last_transaction_lt || ""}`;
      const event = { ...message, event_id: eventId, received_at: new Date().toISOString() };
      this.persistAndBroadcast(event);
    } catch {
      this.broadcast({ type: "feed_status", status: "error", error: "Invalid notification from TON Streaming API" });
    }
  }

  persistAndBroadcast(event) {
    this.eventWriteQueue = this.eventWriteQueue.catch(() => undefined).then(async () => {
      const current = await this.ctx.storage.get("events") || [];
      const withoutSuperseded = event.type === "trace_invalidated" && event.trace_external_hash_norm
        ? current.filter((item) => item.trace_external_hash_norm !== event.trace_external_hash_norm)
        : current.filter((item) => item.event_id !== event.event_id);
      const next = [event, ...withoutSuperseded].slice(0, MAX_EVENTS);
      await this.ctx.storage.put("events", next);
      this.broadcast({ type: "chain_event", event });
    });
    return this.eventWriteQueue;
  }

  closeUpstream() {
    const socket = this.upstream;
    this.upstream = null;
    if (socket) {
      try { socket.close(1000, "No connected Mini App clients"); } catch { /* Ignore close races. */ }
    }
  }

  async refresh(address) {
    if (this.refreshPromise) return this.refreshPromise;
    this.refreshPromise = this.refreshOnce(address);
    try { return await this.refreshPromise; }
    finally { this.refreshPromise = null; }
  }

  async refreshOnce(address) {
    const existing = await this.ctx.storage.get("snapshot");
    if (existing && Date.now() - Date.parse(existing.fetchedAt) < POLL_INTERVAL_MS) return existing;
    const upstream = this.env.UPSTREAM_BALANCES_URL;
    if (!upstream) {
      this.broadcast({ type: "error", error: "UPSTREAM_BALANCES_URL is not configured" });
      return null;
    }
    const url = new URL(upstream);
    if (address) url.searchParams.set("address", address);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
        cf: { cacheTtl: 0, cacheEverything: false },
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload || typeof payload.fetchedAt !== "string"
        || !Number.isFinite(Date.parse(payload.fetchedAt))
        || !payload.balances || typeof payload.balances !== "object" || Array.isArray(payload.balances)) {
        throw new Error(`Balance API returned HTTP ${response.status}`);
      }
      const snapshot = { ...payload, receivedAt: new Date().toISOString() };
      await this.ctx.storage.put("snapshot", snapshot);
      this.broadcast({ type: "snapshot", data: snapshot });
      return snapshot;
    } catch (error) {
      this.broadcast({ type: "error", error: error instanceof Error ? error.message : "Balance refresh failed" });
      return existing || null;
    } finally {
      clearTimeout(timeout);
    }
  }

  broadcast(message) {
    const encoded = JSON.stringify(message);
    for (const socket of this.ctx.getWebSockets()) {
      try { socket.send(encoded); } catch { /* A disconnected client is removed by the runtime. */ }
    }
  }

  async scheduleNextAlarm() {
    if (this.ctx.getWebSockets().length > 0) {
      await this.ctx.storage.setAlarm(Date.now() + Math.min(POLL_INTERVAL_MS, STREAM_PING_INTERVAL_MS));
    }
  }
}
