import bot from "./bot-worker.js";

const UPDATE_LEASE_MS = 10 * 60 * 1000;
const UPDATE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const ALARM_INTERVAL_MS = 24 * 60 * 60 * 1000;

// The Durable Object is the atomic receipt store for Telegram update_id.
// It intentionally provides deduplication + at-least-once processing, not
// exactly-once delivery to external Telegram APIs.
export class TelegramUpdateCoordinator {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request) {
    let update;
    try {
      update = await request.clone().json();
    } catch {
      return new Response("bad request", { status: 400 });
    }
    if (!Number.isSafeInteger(update?.update_id) || update.update_id < 0) {
      return new Response("invalid update_id", { status: 400 });
    }

    const key = `update:${update.update_id}`;
    const claimId = crypto.randomUUID();
    const now = Date.now();

    // Arm recovery before writing a processing claim. If the isolate is
    // terminated immediately after the claim transaction, the alarm still
    // exists and can reclaim the abandoned update after its lease expires.
    await this.state.storage.setAlarm(now + UPDATE_LEASE_MS);

    const claim = await this.state.storage.transaction(async (tx) => {
      const current = await tx.get(key);
      if (current?.status === "completed") return "completed";
      if (
        current?.status === "processing" &&
        now - current.startedAt < UPDATE_LEASE_MS
      ) {
        return "processing";
      }
      await tx.put(key, { status: "processing", startedAt: now, claimId });
      return "claimed";
    });

    if (claim === "completed") return new Response("ok");
    if (claim === "processing") {
      return new Response("update is already processing", {
        status: 503,
        headers: { "retry-after": "2" },
      });
    }

    try {
      const response = await bot.fetch(request, this.env);
      if (!response.ok) {
        await this.releaseClaim(key, claimId);
        return response;
      }
      await this.state.storage.transaction(async (tx) => {
        const current = await tx.get(key);
        if (current?.claimId === claimId) {
          await tx.put(key, {
            status: "completed",
            completedAt: Date.now(),
          });
        }
      });
      await this.state.storage.setAlarm(Date.now() + ALARM_INTERVAL_MS);
      return response;
    } catch (error) {
      await this.releaseClaim(key, claimId);
      console.error("Telegram update coordinator failed", error?.message || "unknown error");
      return new Response("processing failed", { status: 500 });
    }
  }

  async releaseClaim(key, claimId) {
    await this.state.storage.transaction(async (tx) => {
      const current = await tx.get(key);
      if (current?.claimId === claimId) await tx.delete(key);
    });
  }

  async alarm() {
    const cutoff = Date.now() - UPDATE_RETENTION_MS;
    const records = await this.state.storage.list({ prefix: "update:" });
    let remaining = false;
    const staleProcessingCutoff = Date.now() - UPDATE_LEASE_MS;
    for (const [key, value] of records) {
      if (
        (value?.status === "completed" && value.completedAt < cutoff) ||
        (value?.status === "processing" && value.startedAt < staleProcessingCutoff)
      ) {
        await this.state.storage.delete(key);
      } else {
        remaining = true;
      }
    }
    // Durable Object list() is bounded; keep pruning in batches when full.
    if (remaining || records.size >= 1000) {
      await this.state.storage.setAlarm(Date.now() + ALARM_INTERVAL_MS);
    }
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname.startsWith("/api/")) {
      return bot.fetch(request, env, ctx);
    }
    if (
      !env.WEBHOOK_SECRET ||
      request.headers.get("x-telegram-bot-api-secret-token") !== env.WEBHOOK_SECRET
    ) {
      return new Response("forbidden", { status: 403 });
    }
    const id = env.TELEGRAM_UPDATES.idFromName("telegram-update-coordinator");
    return env.TELEGRAM_UPDATES.get(id).fetch(request);
  },

  async scheduled(controller, env, ctx) {
    return bot.scheduled(controller, env, ctx);
  },
};
