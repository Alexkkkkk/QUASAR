#!/usr/bin/env node
import { RETRACE_TESTNET_NETWORK, retraceTrace } from "@ton/retracer-core";

const txHash = process.env.TON_TRACE_TX_HASH?.trim().toLowerCase();
if (!txHash || !/^[0-9a-f]{64}$/.test(txHash)) {
  console.error(
    "Set TON_TRACE_TX_HASH to a 64-character hexadecimal TON testnet transaction hash.",
  );
  process.exit(2);
}

const replay = await retraceTrace(RETRACE_TESTNET_NETWORK, txHash);
const transactionHashes = Object.keys(replay.transactions ?? {});
const summary = {
  network: "testnet",
  inputTransactionHash: txHash,
  rootTransactionHash: replay.rootTxHash,
  transactionCount: transactionHashes.length,
  transactionHashes,
  stateUpdateHashOk: replay.stateUpdateHashOk,
  emulatorVersion: replay.emulatorVersion,
};

console.log(JSON.stringify(summary, null, 2));
if (replay.stateUpdateHashOk !== true) {
  console.error("Trace replay diverged from the on-chain state update; do not trust replayed state.");
  process.exitCode = 1;
}
