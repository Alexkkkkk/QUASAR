import assert from "node:assert/strict";
import test from "node:test";
import { Address, beginCell } from "@ton/core";
import { keyPairFromSeed, sign } from "@ton/crypto";
import {
  AI_DECISION_DOMAIN,
  SIGNED_DECISION_OPCODE,
  buildSignedDecisionCell,
  publicKeyToUint256,
  signOracleDecision,
  validateSignedDecisionTtl,
  type SignedDecisionArgs,
} from "../scripts/ai_oracle.js";

const keyPair = keyPairFromSeed(Buffer.from("42".repeat(32), "hex"));
const domain = {
  contractAddress: Address.parse(`0:${"11".repeat(32)}`),
  networkGlobalId: -3,
};

const cases: Array<{
  name: string;
  action: SignedDecisionArgs["action"];
  value: number;
  actionId: number;
}> = [
  { name: "heartbeat", action: "heartbeat", value: 0, actionId: 0 },
  { name: "burn-share update", action: "setBurnShare", value: 25, actionId: 1 },
  { name: "one-way pause", action: "pause", value: 1, actionId: 2 },
];

test("signed-decision payload matches the independently encoded on-chain field order", () => {
  for (const item of cases) {
    const args: SignedDecisionArgs = {
      queryId: 0x0102030405060708n,
      nonce: 17n,
      validUntil: 1_900_000_000,
      action: item.action,
      value: item.value,
      payloadHash: 0x123456789abcdefn,
    };

    const expected = beginCell()
      .storeUint(AI_DECISION_DOMAIN, 32)
      .storeAddress(domain.contractAddress)
      .storeInt(domain.networkGlobalId, 32)
      .storeUint(args.queryId, 64)
      .storeUint(args.nonce, 64)
      .storeUint(args.validUntil, 32)
      .storeUint(item.actionId, 8)
      .storeUint(item.value, 16)
      .storeUint(args.payloadHash!, 256)
      .endCell();

    const actual = buildSignedDecisionCell(args, domain);
    assert.equal(actual.hash().toString("hex"), expected.hash().toString("hex"), item.name);
  }
});

test("signOracleDecision signs the exact cell hash with Ed25519", () => {
  for (const item of cases) {
    const args: SignedDecisionArgs = {
      queryId: 9n,
      nonce: 10n,
      validUntil: 1_900_000_000,
      action: item.action,
      value: item.value,
      payloadHash: 0x55n,
    };
    const signed = signOracleDecision(args, keyPair, domain);
    const expectedSignature = sign(signed.payload.hash(), keyPair.secretKey);

    assert.equal(signed.signatureHex, expectedSignature.toString("hex"), item.name);
    assert.equal(signed.payloadHashHex, signed.payload.hash().toString("hex"));
    assert.equal(signed.signatureHex.length, 128);
  }
});

test("signed message body uses the pinned opcode and carries the same fields and signature", () => {
  const args: SignedDecisionArgs = {
    queryId: 0x1122334455667788n,
    nonce: 23n,
    validUntil: 1_900_000_001,
    action: "pause",
    value: 1,
    payloadHash: 0x9876n,
  };
  const signed = signOracleDecision(args, keyPair, domain);
  const body = signed.body.beginParse();

  assert.equal(body.loadUint(32), SIGNED_DECISION_OPCODE);
  assert.equal(body.loadUintBig(64), args.queryId);
  assert.equal(body.loadUintBig(64), args.nonce);
  assert.equal(body.loadUint(32), args.validUntil);
  assert.equal(body.loadUint(8), 2);
  assert.equal(body.loadUint(16), args.value);
  assert.equal(body.loadUintBig(256), args.payloadHash);
  assert.equal(body.loadBuffer(64).toString("hex"), signed.signatureHex);
  body.endParse();
});

test("oracle public key is encoded as the contract's uint256 big-endian value", () => {
  assert.equal(publicKeyToUint256(keyPair), BigInt(`0x${keyPair.publicKey.toString("hex")}`));
});

test("signed-decision signatures bind the exact contract address and TON global ID", () => {
  const args: SignedDecisionArgs = {
    queryId: 1n,
    nonce: 2n,
    validUntil: 1_900_000_000,
    action: "heartbeat",
    value: 0,
    payloadHash: 3n,
  };
  const expected = buildSignedDecisionCell(args, domain);
  const otherContract = buildSignedDecisionCell(args, {
    ...domain,
    contractAddress: Address.parse(`0:${"22".repeat(32)}`),
  });
  const otherNetwork = buildSignedDecisionCell(args, {
    ...domain,
    networkGlobalId: -239,
  });
  assert.notEqual(expected.hash().toString("hex"), otherContract.hash().toString("hex"));
  assert.notEqual(expected.hash().toString("hex"), otherNetwork.hash().toString("hex"));
});

test("signed-decision TTL accepts only the on-chain 1..600 second window", () => {
  assert.doesNotThrow(() => validateSignedDecisionTtl(1));
  assert.doesNotThrow(() => validateSignedDecisionTtl(600));
  for (const invalid of [0, -1, 601, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => validateSignedDecisionTtl(invalid));
  }
});
