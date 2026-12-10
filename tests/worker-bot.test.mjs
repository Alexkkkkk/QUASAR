import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/bot-worker.js';

class MemoryKV {
  values = new Map();
  async get(key, type) {
    const value = this.values.get(key);
    if (value === undefined) return null;
    return type === 'json' ? JSON.parse(value) : value;
  }
  async put(key, value) { this.values.set(key, String(value)); }
  async delete(key) { this.values.delete(key); }
  async list({ prefix = '' } = {}) {
    return { keys: [...this.values.keys()].filter((key) => key.startsWith(prefix)).map((name) => ({ name })) };
  }
}

const env = () => ({ BOT_TOKEN: 'test-token', WEBHOOK_SECRET: 'secret', CACHE: new MemoryKV() });
const telegramStub = (t) => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ method: String(url).split('/').at(-1), body: JSON.parse(options.body || '{}') });
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  return calls;
};
const post = (body, environment) => worker.fetch(new Request('https://worker.test/', {
  method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'secret', 'content-type': 'application/json' }, body: JSON.stringify(body),
}), environment);

test('health endpoint responds without a Telegram update', async () => {
  const response = await worker.fetch(new Request('https://worker.test/'), {});
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'ok');
});

test('webhook rejects missing or invalid secret', async () => {
  const response = await worker.fetch(new Request('https://worker.test/', { method: 'POST', body: '{}' }), env());
  assert.equal(response.status, 403);
});

test('/start sends HTML menu with inline keyboard and tracks user', async (t) => {
  const environment = env(); const calls = telegramStub(t);
  const response = await post({ message: { chat: { id: 42 }, text: '/start' } }, environment);
  assert.equal(response.status, 200);
  assert.equal(calls[0].method, 'sendMessage');
  assert.equal(calls[0].body.parse_mode, 'HTML');
  assert.ok(calls[0].body.reply_markup.inline_keyboard.length >= 5);
  assert.equal(await environment.CACHE.get('users:total'), '1');
  assert.equal(await environment.CACHE.get('messages:total'), '1');
});

test('/lang persists selection and localizes subsequent replies', async (t) => {
  const environment = env(); const calls = telegramStub(t);
  await post({ message: { chat: { id: 7 }, text: '/lang en' } }, environment);
  await post({ message: { chat: { id: 7 }, text: '/about' } }, environment);
  assert.equal(await environment.CACHE.get('lang:7'), 'en');
  assert.match(calls[1].body.text, /pre-launch TON Jetton/);
});

test('inline query returns matching testnet contract result', async (t) => {
  const calls = telegramStub(t);
  await post({ inline_query: { id: 'inline-1', query: 'QuasarDeFi' } }, env());
  assert.equal(calls[0].method, 'answerInlineQuery');
  assert.equal(calls[0].body.results.length, 1);
  assert.match(calls[0].body.results[0].input_message_content.message_text, /QuasarDeFi/);
});

test('pre-checkout query is answered affirmatively', async (t) => {
  const calls = telegramStub(t);
  await post({ pre_checkout_query: { id: 'checkout-1' } }, env());
  assert.equal(calls[0].method, 'answerPreCheckoutQuery');
  assert.equal(calls[0].body.ok, true);
});

test('/pool calls TON testnet getter and caches the result', async (t) => {
  const environment = env();
  const originalFetch = globalThis.fetch;
  let getterCalls = 0;
  const telegramCalls = [];
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes('runGetMethod')) {
      getterCalls++;
      return new Response(JSON.stringify({ ok: true, result: { exit_code: 0, stack: [['num', '0x3b9aca00'], ['num', '0x77359400'], ['num', '0x5f5e100']] } }), { status: 200 });
    }
    telegramCalls.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  await post({ message: { chat: { id: 19 }, text: '/pool' } }, environment);
  await post({ message: { chat: { id: 19 }, text: '/pool' } }, environment);
  assert.equal(getterCalls, 1);
  assert.equal(telegramCalls.length, 2);
  assert.match(telegramCalls[0].text, /1/);
  assert.match(telegramCalls[1].text, /cached|кэша/);
});
