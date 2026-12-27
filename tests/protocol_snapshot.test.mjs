import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeRunGetMethodResponse, readInteger } from '../telegram-mini-app/functions/api/toncenter-stack.js';

test('normalizes TON Center v3 top-level getter result', () => {
  const stack = normalizeRunGetMethodResponse({
    gas_used: 1200,
    exit_code: 0,
    stack: [
      { type: 'num', value: '12345678901234567890' },
      { type: 'num', value: '0x10' },
    ],
  });
  assert.equal(readInteger(stack[0], 'poolInfo'), '12345678901234567890');
  assert.equal(readInteger(stack[1], 'poolInfo'), '16');
});

test('accepts the legacy v2 JSON-RPC result envelope and tuple stack entries', () => {
  const stack = normalizeRunGetMethodResponse({
    result: { exit_code: 0, stack: [['num', '0x2a']] },
  });
  assert.equal(readInteger(stack[0], 'farmInfo'), '42');
});

test('rejects unsuccessful getter execution', () => {
  assert.throws(
    () => normalizeRunGetMethodResponse({ exit_code: 13, stack: [] }),
    /exit_code 13/,
  );
});

test('rejects missing stacks and non-numeric stack entries', () => {
  assert.throws(() => normalizeRunGetMethodResponse({ exit_code: 0 }), /stack array/);
  assert.throws(() => readInteger({ type: 'cell', value: 'abc' }, 'poolInfo'), /numeric TVM stack item/);
  assert.throws(() => readInteger({ type: 'num', value: 1 }, 'poolInfo'), /integer encoded/);
  assert.throws(() => readInteger(['num', 'not-a-number'], 'poolInfo'), /integer encoded/);
});
