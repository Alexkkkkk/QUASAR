const ADDRESS_PATTERN = /^[A-Za-z0-9_-]{48}$/;
const POLL_INTERVAL_MS = 30_000;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/ws" && url.pathname !== "/snapshot") {
      return json({ error: "Not found" }, 404);
    }
    if (request.method !== "GET") {
      return json({ error: "Method not allowed" }, 405);
    }

    const address = url.searchParams.get("address") || "";
    if (address && !ADDRESS_PATTERN.test(address)) {
      return json({ error: "Invalid TON address" }, 400);
    }
    if (!env.BALANCE_HUB) return json({ error: "Balance hub is not configured" }, 503);

    const id = env.BALANCE_HUB.idFromName(address || "__public__");
    const stub = env.BALANCE_HUB.get(id);
    return stub.fetch(new Request(`https://balance-hub.internal${url.pathname}${url.search}`, request));
  },
};

export class BalanceHub {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.refreshPromise = null;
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
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return json({ error: "WebSocket upgrade required" }, 426);
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ address });

    const snapshot = await this.ctx.storage.get("snapshot");
    if (snapshot) server.send(JSON.stringify({ type: "snapshot", data: snapshot }));
    else server.send(JSON.stringify({ type: "status", status: "connecting" }));

    await this.refresh(address);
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
    }
  }

  async webSocketError() {
    if (this.ctx.getWebSockets().length === 0) {
      await this.ctx.storage.deleteAlarm();
    }
  }

  async alarm() {
    const sockets = this.ctx.getWebSockets();
    if (sockets.length === 0) return;

    const attachments = sockets.map((socket) => socket.deserializeAttachment() || {});
    const addresses = [...new Set(attachments.map((item) => item.address || ""))];
    for (const address of addresses) await this.refresh(address);
    await this.scheduleNextAlarm();
  }

  async refresh(address) {
    if (this.refreshPromise) return this.refreshPromise;
    this.refreshPromise = this.refreshOnce(address);
    try {
      return await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
    }
  }

  async refreshOnce(address) {
    const existing = await this.ctx.storage.get("snapshot");
    if (existing && Date.now() - Date.parse(existing.fetchedAt) < 10_000) return existing;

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
        || !payload.balances || typeof payload.balances !== "object"
        || Array.isArray(payload.balances)) {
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
      await this.ctx.storage.setAlarm(Date.now() + POLL_INTERVAL_MS);
    }
  }
}
