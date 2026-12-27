const NUMBER_TYPES = new Set(['num', 'number', 'tvm.stackEntryNumber']);

function parseNumberValue(value, method = 'getter') {
  if (typeof value !== 'string' || !/^-?(?:0x[0-9a-f]+|[0-9]+)$/i.test(value)) {
    throw new Error(`${method}: expected an integer encoded as a decimal or hexadecimal string`);
  }
  try {
    return BigInt(value).toString();
  } catch {
    throw new Error(`${method}: invalid integer value`);
  }
}

export function normalizeRunGetMethodResponse(payload) {
  const result = payload?.result && typeof payload.result === 'object'
    ? payload.result
    : payload;
  if (!result || !Array.isArray(result.stack)) {
    throw new Error('Toncenter getter response does not contain a stack array');
  }
  if (result.exit_code !== 0) {
    throw new Error(`Toncenter getter failed with exit_code ${String(result.exit_code)}`);
  }
  return result.stack;
}

export function readInteger(item, method) {
  if (item === undefined || item === null) {
    throw new Error(`${method}: getter response is missing a stack item`);
  }

  let type;
  let value;
  if (Array.isArray(item)) {
    [type, value] = item;
  } else if (typeof item === 'object') {
    type = item.type ?? item['@type'];
    value = item.value ?? item.number;
  }

  if (!NUMBER_TYPES.has(type)) {
    throw new Error(`${method}: expected a numeric TVM stack item`);
  }
  return parseNumberValue(value, method);
}
