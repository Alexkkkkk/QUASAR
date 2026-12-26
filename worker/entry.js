import bot from "./bot-worker.js";

const UPDATE_LEASE_MS = 10 * 60 * 1000;
const UPDATE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const ALARM_RETRY_MS = 60 * 1000;

function isTelegramMember(member) {
  return ["creator", "administrator", "member"].includes(member?.status) ||
    (member?.status === "restricted" && member?.is_member === true);
}

function collectJoinKeys(update) {
  const keys = new Set();
  const message = update?.message;
  if (
    (message?.chat?.type === "group" || message?.chat?.type === "supergroup") &&
    Array.isArray(message.new_chat_members)
  ) {
    for (const user of message.new_chat_members) {
      if (Number.isSafeInteger(user?.id) && !user.is_bot) {
        keys.add(`join:${message.chat.id}:${user.id}`);
      }
    }
  }

  const membership = update?.chat_member;
  if (
    (membership?.chat?.type === "group" || membership?.chat?.type === "supergroup") &&
    isTelegramMember(membership.new_chat_member) &&
    !isTelegramMember(membership.old_chat_member)
  ) {
    const userId = membership.new_chat_member?.user?.id;
    if (Number.isSafeInteger(userId) && !membership.new_chat_member.user.is_bot) {
      keys.add(`join:${membership.chat.id}:${userId}`);
    }
  }
  return [...keys];
}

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
    const joinKeys = collectJoinKeys(update);

    // Arm recovery before writing a processing claim. If the isolate is
    // terminated immediately after the claim transaction, the alarm still
    // exists and can reclaim the abandoned update after its lease expires.
    await this.armRecoveryAlarm(now + UPDATE_LEASE_MS);

    const claim = await this.state.storage.transaction(async (tx) => {
      const current = await tx.get(key);
      if (current?.status === "completed") return "completed";
      if (
        current?.status === "processing" &&
        now - current.startedAt < UPDATE_LEASE_MS
      ) {
        return "processing";
      }
      for (const joinKey of joinKeys) {
        const joinClaim = await tx.get(joinKey);
        if (
          joinClaim?.status === "processing" &&
          now - joinClaim.startedAt < UPDATE_LEASE_MS
        ) {
          return "processing";
        }
      }
      await tx.put(key, { status: "processing", startedAt: now, claimId });
      for (const joinKey of joinKeys) {
        await tx.put(joinKey, { status: "processing", startedAt: now, claimId });
      }
      return "claimed";
    });
    await this.scheduleNextAlarm();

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
        await this.releaseClaim(key, claimId, joinKeys);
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
        for (const joinKey of joinKeys) {
          const joinClaim = await tx.get(joinKey);
          if (joinClaim?.claimId === claimId) await tx.delete(joinKey);
        }
      });
      await this.scheduleNextAlarm();
      return response;
    } catch (error) {
      await this.releaseClaim(key, claimId, joinKeys);
      console.error("Telegram update coordinator failed", error?.message || "unknown error");
      return new Response("processing failed", { status: 500 });
    }
  }

  async releaseClaim(key, claimId, joinKeys = []) {
    await this.state.storage.transaction(async (tx) => {
      const current = await tx.get(key);
      if (current?.claimId === claimId) await tx.delete(key);
      for (const joinKey of joinKeys) {
        const joinClaim = await tx.get(joinKey);
        if (joinClaim?.claimId === claimId) await tx.delete(joinKey);
      }
    });
    await this.scheduleNextAlarm();
  }

  async armRecoveryAlarm(timestamp) {
    const existingAlarm = await this.state.storage.getAlarm();
    if (existingAlarm === null || existingAlarm > timestamp) {
      await this.state.storage.setAlarm(timestamp);
    }
  }

  async scheduleNextAlarm() {
    const now = Date.now();
    const records = await this.state.storage.list({ prefix: "update:" });
    const joinClaims = await this.state.storage.list({ prefix: "join:" });
    const existingAlarm = await this.state.storage.getAlarm();
    // An alarm that has already fired must not be promoted to a fresh
    // near-immediate alarm when there are no remaining receipts.
    let nextAlarmAt =
      Number.isFinite(existingAlarm) && existingAlarm > now ? existingAlarm : Infinity;
    for (const value of records.values()) {
      if (value?.status === "processing" && Number.isFinite(value.startedAt)) {
        nextAlarmAt = Math.min(nextAlarmAt, value.startedAt + UPDATE_LEASE_MS);
      } else if (value?.status === "completed" && Number.isFinite(value.completedAt)) {
        nextAlarmAt = Math.min(nextAlarmAt, value.completedAt + UPDATE_RETENTION_MS);
      }
    }
    for (const value of joinClaims.values()) {
      if (value?.status === "processing" && Number.isFinite(value.startedAt)) {
        nextAlarmAt = Math.min(nextAlarmAt, value.startedAt + UPDATE_LEASE_MS);
      }
    }
    // list() is bounded. Recheck frequently if a full page may hide earlier work.
    if (records.size >= 1000 || joinClaims.size >= 1000) {
      nextAlarmAt = Math.min(nextAlarmAt, now + ALARM_RETRY_MS);
    }
    if (Number.isFinite(nextAlarmAt)) {
      await this.state.storage.setAlarm(Math.max(now + 1000, nextAlarmAt));
    }
  }

  async alarm() {
    const now = Date.now();
    const records = await this.state.storage.list({ prefix: "update:" });
    const joinClaims = await this.state.storage.list({ prefix: "join:" });
    for (const [key] of [...records, ...joinClaims]) {
      // Re-read and delete under the same transaction. A webhook may reclaim
      // an expired lease after list() returns but before cleanup reaches it;
      // deleting the stale snapshot would erase that fresh claim.
      await this.state.storage.transaction(async (tx) => {
        const current = await tx.get(key);
        const expiredCompleted =
          current?.status === "completed" &&
          Number.isFinite(current.completedAt) &&
          current.completedAt < now - UPDATE_RETENTION_MS;
        const expiredProcessing =
          current?.status === "processing" &&
          Number.isFinite(current.startedAt) &&
          current.startedAt < now - UPDATE_LEASE_MS;
        if (expiredCompleted || expiredProcessing) await tx.delete(key);
      });
    }
    await this.scheduleNextAlarm();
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
