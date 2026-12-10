import { useCallback, useEffect, useRef, useState } from "react";
import { getInitData } from "../lib/telegram";

const AUTO_REFRESH_INTERVAL_MS = 60_000;
const REQUEST_TIMEOUT_MS = 15_000;

interface BotStatus {
  checkedAt: string;
  bot: { ok: boolean; username?: string; latencyMs?: number; error?: string };
  webhook: {
    ok: boolean;
    urlHost?: string | null;
    pendingUpdateCount?: number | null;
    lastErrorMessage?: string | null;
    lastErrorDate?: string | null;
    maxConnections?: number | null;
    latencyMs?: number;
    error?: string;
  };
  worker: { ok: boolean; response?: string; latencyMs?: number; error?: string };
}

interface StatusRow {
  label: string;
  value: string;
  state: "ok" | "bad" | "neutral";
}

function timeOf(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleTimeString("ru-RU", {
        timeZone: "UTC",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
}

function hostOf(url: string | null | undefined): string {
  if (!url) return "—";
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function buildRows(status: BotStatus): StatusRow[] {
  const rows: StatusRow[] = [];
  rows.push(
    status.bot.ok
      ? {
          label: "Бот",
          value: `@${status.bot.username ?? "unknown"} · ${status.bot.latencyMs ?? "—"} мс`,
          state: "ok",
        }
      : {
          label: "Бот",
          value: `Недоступен: ${status.bot.error ?? "неизвестная ошибка"}`,
          state: "bad",
        },
  );
  if (status.webhook.ok) {
    rows.push({
      label: "Вебхук",
      value: hostOf(status.webhook.urlHost) || "не задан",
      state: status.webhook.urlHost ? "ok" : "bad",
    });
    const pending = status.webhook.pendingUpdateCount;
    rows.push({
      label: "Ожидают доставки",
      value: pending === null || pending === undefined ? "неизвестно" : String(pending),
      state: pending === null || pending === undefined ? "neutral" : pending === 0 ? "ok" : "bad",
    });
    rows.push({
      label: "Последняя ошибка",
      value: status.webhook.lastErrorMessage
        ? `${status.webhook.lastErrorMessage} (${status.webhook.lastErrorDate ? timeOf(status.webhook.lastErrorDate) : "—"})`
        : "нет",
      state: status.webhook.lastErrorMessage ? "bad" : "ok",
    });
  } else {
    rows.push({
      label: "Вебхук",
      value: `Недоступен: ${status.webhook.error ?? "неизвестная ошибка"}`,
      state: "bad",
    });
  }
  rows.push(
    status.worker.ok
      ? {
          label: "Бэкенд-воркер",
          value: `«${status.worker.response ?? "ok"}» · ${status.worker.latencyMs ?? "—"} мс`,
          state: "ok",
        }
      : {
          label: "Бэкенд-воркер",
          value: `Недоступен: ${status.worker.error ?? "неизвестная ошибка"}`,
          state: "bad",
        },
  );
  return rows;
}

export function MonitoringPanel() {
  const [status, setStatus] = useState<BotStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const initData = getInitData();
      const response = await fetch("/api/bot-status", {
        method: "GET",
        headers: {
          Accept: "application/json",
          ...(initData ? { "X-Telegram-Init-Data": initData } : {}),
        },
        cache: "no-store",
        signal: controller.signal,
      });
      const payload = (await response.json()) as { error?: unknown };
      if (!response.ok) {
        throw new Error(
          typeof payload.error === "string"
            ? payload.error
            : `Сервер мониторинга вернул HTTP ${response.status}`,
        );
      }
      setStatus(payload as unknown as BotStatus);
      setError(null);
    } catch (reason) {
      setError(
        reason instanceof DOMException && reason.name === "AbortError"
          ? "Сервер мониторинга не ответил за 15 секунд"
          : reason instanceof Error
            ? reason.message
            : "Не удалось получить статус систем",
      );
    } finally {
      window.clearTimeout(timeout);
      inFlight.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, AUTO_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const rows = status ? buildRows(status) : [];

  return (
    <section className="panel protocol-panel" aria-label="Мониторинг систем QUASAR">
      <div className="protocol-panel-head">
        <div>
          <span className="live-read-dot" />
          <span className="card-kicker">SYSTEM MONITORING</span>
        </div>
        <button
          type="button"
          className="refresh-button"
          onClick={() => void refresh()}
          disabled={loading}
          aria-label="Обновить статус систем"
        >
          <svg
            className={loading ? "refresh-icon spinning" : "refresh-icon"}
            viewBox="0 0 20 20"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M16.4 8A6.5 6.5 0 0 0 5.2 4.9L3.7 6.4M3.7 6.4V3.7M3.7 6.4h2.7M3.6 12a6.5 6.5 0 0 0 11.2 3.1l1.5-1.5m0 0v2.7m0-2.7h-2.7"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span>{loading ? "Сверяю…" : "Обновить"}</span>
        </button>
      </div>
      {rows.length > 0 ? (
        <div className="monitor-list">
          {rows.map((row) => (
            <div className="monitor-row" key={row.label}>
              <span className="monitor-key">{row.label}</span>
              <span className={`monitor-val ${row.state}`}>{row.value}</span>
            </div>
          ))}
        </div>
      ) : null}
      {error ? (
        <p className="rpc-status error-status" role="status">
          {error} Проверка повторится автоматически не позднее чем через 60 сек.
        </p>
      ) : null}
      {status ? (
        <p className="monitor-meta" role="status">
          Проверено в {timeOf(status.checkedAt)} UTC · обновление каждые 60 сек · данные берутся
          сервером Mini App: токен бота не покидает Cloudflare.
        </p>
      ) : null}
      <div className="read-only-footer">
        <span>getMe · getWebhookInfo · worker health</span>
        <span className="read-only-lock">
          <span aria-hidden="true">◈</span> Только чтение
        </span>
      </div>
    </section>
  );
}
