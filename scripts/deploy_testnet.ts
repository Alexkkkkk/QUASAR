/**
 * STATUS: SCAFFOLD, NOT YET EXECUTABLE.
 *
 * Blocked by an Acton 1.2.1 codegen defect: tolk/build/synchronized/wrappers-ts/
 * QuasarMaster.gen.ts calls invokeCustomPackToBuilder / invokeCustomUnpackFromSlice
 * (13 call sites) but never defines them, so QuasarMasterStorage.toCell() throws
 * "invokeCustomPackToBuilder is not defined" before any message is built.
 * The ABI DOES set custom_pack_unpack {pack_to_builder:true, unpack_from_slice:true}
 * for MasterCore/MasterAi/MasterUser/MasterGov/QuasarMasterStorage, and the shared
 * generator template contains that block behind {{if:has_customPackUnpack}} -
 * the block is simply not emitted. Fix upstream, then this script runs unchanged.
 */
/**
 * QUASAR testnet deployment adapter — operator-run, deliberately outside the
 * default CI pipeline.
 *
 * This is the StateInit builder that docs/TESTNET_DEPLOY_CHECKLIST.md requires
 * but the repository does not ship. It mirrors `newQuasarMasterStorage()` from
 * tolk/contracts/QuasarMaster.tolk field-for-field, so the initial storage cell
 * is identical in layout to the one the contract's own Tolk test suite deploys.
 *
 * Usage:
 *   DRY_RUN=1 npx tsx scripts/deploy_testnet.ts    # prints the address, sends nothing
 *   npx tsx scripts/deploy_testnet.ts              # signs and broadcasts to testnet
 *
 * Env:
 *   MNEMONIC           24 words, space-separated or a JSON array. Required for a
 *                      real deploy. Never commit it; never paste it in chat.
 *   TONCENTER_API_KEY  testnet key from https://toncenter.com/api/v2/
 *   DEPLOY_VALUE       TON attached to the deploy message (default 0.5)
 *   METADATA_URL       TEP-64 off-chain metadata URL baked into init data
 *   NETWORK            must be "testnet" — mainnet is refused by design
 */
import { keyPairFromSeed, mnemonicToPrivateKey } from "@ton/crypto";
import {
  Address,
  Cell,
  Dictionary,
  SendMode,
  beginCell,
  internal,
  storeStateInit,
  toNano,
} from "@ton/core";
import { TonClient, WalletContractV4 } from "@ton/ton";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  MasterAi,
  MasterCore,
  MasterGov,
  MasterUser,
  QuasarMaster,
  QuasarMasterStorage,
} from "../tolk/build/synchronized/wrappers-ts/QuasarMaster.gen.ts";

const DRY_RUN = process.env.DRY_RUN === "1" || process.env.DRY_RUN === "true";
const NETWORK = process.env.NETWORK ?? "testnet";
const DEPLOY_VALUE = process.env.DEPLOY_VALUE ?? "0.5";
const METADATA_URL =
  process.env.METADATA_URL ?? "https://alexkkkkk.github.io/QUASAR/metadata.json";

if (NETWORK !== "testnet") {
  throw new Error(`refusing to run: NETWORK=${NETWORK}; this adapter is testnet-only`);
}

// Mirrors tolk/contracts/QuasarCommon.tolk
const QUASAR_MAX_SUPPLY = 1_000_000_000_000_000_000n;
const QUASAR_WALLET_FEE_BPS = 30;
const QUASAR_MAX_TX_BPS = 100;
const QUASAR_MAX_WALLET_BPS = 300;
const QUASAR_TRANSFER_COOLDOWN = 5;

const ZERO_ADDRESS = new Address(0, Buffer.alloc(32, 0));
const emptyDict = () => Dictionary.empty();

/** TEP-64 off-chain content: 0x01 prefix + URL. */
function metadataCell(url: string): Cell {
  return beginCell().storeUint(1, 8).storeStringTail(url).endCell();
}

function loadWalletCode(): Cell {
  const p = resolve(process.cwd(), "tolk/build/synchronized/boc/QuasarWallet.boc");
  const cells = Cell.fromBoc(readFileSync(p));
  if (!cells[0]) throw new Error(`no BOC parsed from ${p}`);
  return cells[0];
}

/** Byte-for-byte mirror of newQuasarMasterStorage(owner, content, walletCode). */
function buildStorage(owner: Address, now: number): QuasarMasterStorage {
  const core = MasterCore.create({
    totalSupply: 0n,
    maxSupply: QUASAR_MAX_SUPPLY,
    mintable: true,
    owner,
    pendingOwner: ZERO_ADDRESS,
    ownerTransferAt: 0n,
    ownerTransferDelay: 172800,
    content: metadataCell(METADATA_URL),
    walletCode: loadWalletCode(),
    reserveBalance: 0n,
    custodyBalance: 0n,
    custodyPayoutSeq: 0n,
    feeBps: QUASAR_WALLET_FEE_BPS,
    feeBurnShare: 50,
    treasury: owner,
    totalBurned: 0n,
    totalFeesCollected: 0n,
    maxTxBps: QUASAR_MAX_TX_BPS,
    maxWalletBps: QUASAR_MAX_WALLET_BPS,
    cooldownSeconds: QUASAR_TRANSFER_COOLDOWN,
    tradingEnabled: true,
    buybackEnabled: true,
    buybackPool: 0n,
    buybackThreshold: 10_000_000_000n,
    buybackCooldown: 3600,
    buybackBurnPercent: 100,
    buybackSwapPending: 0n,
    buybackSwapQueryId: 0n,
    buybackSwapDefiAddress: ZERO_ADDRESS,
    buybackQueries: emptyDict(),
    lastBuybackTime: 0n,
    totalBuybacks: 0n,
    totalQsrBurnedViaBuyback: 0n,
    totalTonSpentOnBuyback: 0n,
    emergencyGuardian: owner,
    defiAddress: ZERO_ADDRESS,
    defiFeeShareBps: 500,
  });

  const ai = MasterAi.create({
    aiOracle: owner,
    aiEnabled: false,
    aiFullAutonomy: false,
    lastRebalanceTime: 0n,
    signalCount: 0n,
    priceHistoryCount: 0n,
    priceHistory: emptyDict(),
    anomalyLog: emptyDict(),
    anomalyIndex: 0n,
    priceHistoryDropped: 0n,
    anomalyDropped: 0n,
    minConfidence: 75,
    emergencyPause: false,
    aiActionCooldown: 21600,
    lastAiActionTime: 0n,
    lastAiQueryId: 0n,
    heartbeatTimeout: 604800,
    lastHeartbeat: BigInt(now),
    ownerOverrideWindow: 86400,
    vetoThresholdBps: 1000,
    aiActionLog: emptyDict(),
    aiActionKind: emptyDict(),
    pendingAiActions: emptyDict(),
    aiActionOldAddress: emptyDict(),
    aiActionOldFeeBps: emptyDict(),
    aiActionOldMintable: emptyDict(),
    aiActionOldEmergencyPause: emptyDict(),
    aiActionOldTrading: emptyDict(),
    aiActionOldBurnShare: emptyDict(),
    aiActionOldMaxTxBps: emptyDict(),
    aiActionOldMaxWalletBps: emptyDict(),
    aiActionOldCooldownSeconds: emptyDict(),
    aiActionOldBuybackThreshold: emptyDict(),
    aiActionOldBuybackCooldown: emptyDict(),
    aiActionOldBuybackBurnPercent: emptyDict(),
    totalVetoStake: 0n,
    vetoEscrows: emptyDict(),
    vetoActionStake: emptyDict(),
    aiOraclePubKey: 0n,
    aiNonce: 0n,
    aiSignedDecisionCount: 0n,
    aiActionIndex: 0n,
  });

  const user = MasterUser.create({
    stakingEnabled: true,
    stakingApyBps: 2000,
    stakingMinStake: toNano("100"),
    stakingLockPeriod: 2592000,
    stakers: emptyDict(),
    totalStaked: 0n,
    stakingRewardsPool: 0n,
    pendingQsrDeposits: emptyDict(),
    referralEnabled: true,
    referralRewardBps: 100,
    referrals: emptyDict(),
    pendingReferralRewards: emptyDict(),
    pendingReferralTotal: 0n,
    vestingEnabled: true,
    teamAllocation: 0n,
    teamClaimed: 0n,
    vestingSchedules: emptyDict(),
  });

  const gov = MasterGov.create({
    govQuorumBps: 1000,
    govVotes: emptyDict(),
    govProposalStake: emptyDict(),
    govProposalCount: 0n,
    govProposalExecuted: emptyDict(),
    pendingFee: 0,
    pendingFeeBurnShare: 0n,
    pendingMaxTx: 0,
    pendingMaxWallet: 0,
    pendingCooldown: 0,
    pendingFeeConfigAt: 0n,
    pendingWalletCode: null,
    walletCodeAt: 0n,
    pendingContent: null,
    contentAt: 0n,
    pendingMasterPayouts: emptyDict(),
    masterPayoutSeq: 0n,
    govProposalContentHash: emptyDict(),
  });

  return QuasarMasterStorage.create({ core, ai, user, gov });
}

function parseMnemonic(): string[] {
  const raw = process.env.MNEMONIC?.trim();
  if (!raw) throw new Error("MNEMONIC is not set");
  const words = raw.startsWith("[") ? (JSON.parse(raw) as string[]) : raw.split(/\s+/);
  if (words.length !== 24) throw new Error(`MNEMONIC must be 24 words, got ${words.length}`);
  return words;
}

async function main() {
  const now = Math.floor(Date.now() / 1000);

  // Dry-run without a mnemonic uses a fixed throwaway seed so the printed address
  // is reproducible across runs. It is not a wallet anyone should fund.
  const key = DRY_RUN && !process.env.MNEMONIC
    ? keyPairFromSeed(Buffer.alloc(32, 0x07))
    : await mnemonicToPrivateKey(parseMnemonic());

  const wallet = WalletContractV4.create({ workchain: 0, publicKey: key.publicKey });
  const storage = buildStorage(wallet.address, now);
  const master = QuasarMaster.fromStorage(storage as never);
  const init = master.init;
  if (!init) throw new Error("wrapper produced no StateInit");

  const stateInitBoc = beginCell()
    .store(storeStateInit({ code: init.code, data: init.data }))
    .endCell();

  const address = master.address;
  const report = {
    network: NETWORK,
    mode: DRY_RUN ? "dry-run (nothing built for broadcast)" : "broadcast",
    ownerWallet: wallet.address.toString({ bounceable: false }),
    masterAddress: address.toString({ bounceable: false }),
    masterAddressRaw: address.toRawString(),
    codeHash: init.code.hash().toString("hex"),
    dataHash: init.data.hash().toString("hex"),
    stateInitHash: stateInitBoc.hash().toString("hex"),
    addressHashMatchesInit: stateInitBoc.hash().equals(Buffer.from(address.hash)),
    metadataUrl: METADATA_URL,
    explorer: `https://testnet.tonviewer.com/${address.toString()}`,
  };
  console.log(JSON.stringify(report, null, 2));

  if (DRY_RUN) {
    console.log("\n[dry-run] address derived from real StateInit. No message signed, no network call.");
    return;
  }

  const apiKey = process.env.TONCENTER_API_KEY;
  if (!apiKey) throw new Error("TONCENTER_API_KEY is not set");

  const client = new TonClient({
    endpoint: "https://testnet.toncenter.com/api/v2/jsonRPC",
    apiKey,
  });
  const opened = client.open(wallet);

  const balance = await client.getBalance(wallet.address);
  console.log(`\n[wallet] balance ${Number(balance) / 1e9} TON`);
  if (balance < toNano("0.05")) {
    throw new Error("wallet balance too low; fund it at https://t.me/testgiver_ton_bot");
  }

  const seqno = await opened.getSeqno();
  await opened.sendTransfer({
    secretKey: key.secretKey,
    seqno,
    sendMode: SendMode.PAY_GAS_SEPARATELY,
    messages: [
      internal({
        to: address,
        value: toNano(DEPLOY_VALUE),
        init,
        body: QuasarMaster.createCellOfDeploy({ queryId: 0n }),
        bounce: false,
      }),
    ],
  });
  console.log(`\n[deploy] transfer sent, seqno=${seqno}`);

  for (let i = 0; i < 30; i += 1) {
    await new Promise((r) => setTimeout(r, 4000));
    const state = await client.getContractState(address);
    console.log(`[poll ${i + 1}] state=${state.state} balance=${state.balance}`);
    if (state.state === "active") {
      console.log(`\n[deployed] ${report.masterAddress}`);
      console.log(`[explorer] ${report.explorer}`);
      return;
    }
  }
  throw new Error("timed out waiting for the account to become active");
}

main().catch((err) => {
  console.error(`[deploy] failed: ${err?.message ?? err}`);
  process.exit(1);
});
