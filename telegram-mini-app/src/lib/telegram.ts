export interface TelegramWebApp {
  colorScheme?: 'light' | 'dark';
  platform?: string;
  version?: string;
  initData?: string;
  themeParams?: Record<string, string | undefined>;
  ready: () => void;
  expand: () => void;
  onEvent?: (eventType: string, callback: () => void) => void;
  offEvent?: (eventType: string, callback: () => void) => void;
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebApp;
    };
  }
}

function applyTelegramTheme(webApp: TelegramWebApp) {
  const root = document.documentElement;
  for (const [key, value] of Object.entries(webApp.themeParams ?? {})) {
    if (!value) continue;
    root.style.setProperty(`--tg-theme-${key.replaceAll('_', '-')}`, value);
  }
  if (webApp.colorScheme) {
    root.dataset.telegramTheme = webApp.colorScheme;
  }
}

export function initializeTelegramWebApp(): (() => void) | null {
  const webApp = window.Telegram?.WebApp;
  if (!webApp) return null;

  const refreshTheme = () => applyTelegramTheme(webApp);
  try {
    refreshTheme();
    webApp.ready();
    webApp.expand();
    webApp.onEvent?.('themeChanged', refreshTheme);
  } catch (error) {
    console.warn('[QUASAR] Telegram WebApp initialization failed', error);
  }

  return () => webApp.offEvent?.('themeChanged', refreshTheme);
}

export function hasTelegramContext(): boolean {
  return Boolean(window.Telegram?.WebApp?.initData);
}

export function getInitData(): string {
  return window.Telegram?.WebApp?.initData ?? '';
}
