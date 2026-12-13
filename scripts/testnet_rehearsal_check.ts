import { readFileSync } from "node:fs";
import { Address } from "@ton/core";

type Category = "happy" | "failure" | "bounce";
export const CANONICAL_MASTER_TARGET = "QuasarMasterCore" as const;
type Contract =
  typeof CANONICAL_MASTER_TARGET | "QuasarWallet" | "QuasarDeFi" | "QuasarAdminTimelock";

type Scenario = {
  id?: string;
  contract?: Contract | "all";
  category?: Category;
  status?: string;
  txHash?: string;
  evidence?: string;
  observedAt?: string;
};

type Evidence = {
  schemaVersion?: number;
  network?: string;
  releaseCommit?: string;
  contracts?: Record<
    string,
    { name?: string; address?: string; codeHash?: string; stateInitHash?: string }
  >;
  roles?: Record<string, string>;
  scenarios?: Scenario[];
  approvals?: Record<string, boolean>;
};

export const REQUIRED_SCENARIOS = [
  ["master-mint", CANONICAL_MASTER_TARGET, "happy"],
  ["master-transfer", CANONICAL_MASTER_TARGET, "happy"],
  ["master-burn", CANONICAL_MASTER_TARGET, "happy"],
  ["master-unauthorized-admin", CANONICAL_MASTER_TARGET, "failure"],
  ["wallet-transfer", "QuasarWallet", "happy"],
  ["wallet-insufficient-balance", "QuasarWallet", "failure"],
  ["wallet-bounce-accounting", "QuasarWallet", "bounce"],
  ["defi-liquidity", "QuasarDeFi", "happy"],
  ["defi-swap", "QuasarDeFi", "happy"],
  ["defi-farming", "QuasarDeFi", "happy"],
  ["defi-bounce", "QuasarDeFi", "bounce"],
  ["timelock-execute-after-delay", "QuasarAdminTimelock", "happy"],
  ["timelock-execute-too-early", "QuasarAdminTimelock", "failure"],
  ["timelock-invalid-target", "QuasarAdminTimelock", "failure"],
  ["all-invalid-message", "all", "failure"],
  ["all-underfunded-bounce", "all", "bounce"],
] as const;

const ROLE_NAMES = ["owner", "admin", "guardian", "treasury", "oracle"] as const;
const HEX64 = /^[0-9a-f]{64}$/i;
const COMMIT40 = /^[0-9a-f]{40}$/i;
const TX_HASH = /^[0-9a-f]{64}$/i;
const ISO_TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|([+-])(\d{2}):(\d{2}))$/;

function fail(message: string): never {
  throw new Error(`[testnet:rehearsal-check] ${message}`);
}

function address(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim() === "") fail(`${label} is required`);
  let parsed: Address;
  try {
    parsed = Address.parse(value);
  } catch {
    fail(`${label} must be a valid TON address`);
  }
  if (parsed.hash.every((byte) => byte === 0)) fail(`${label} must not be the zero address`);
  return parsed.toRawString();
}

function hash(value: unknown, label: string): string {
  if (typeof value !== "string" || !HEX64.test(value))
    fail(`${label} must be a 64-character hex hash`);
  return value.toLowerCase();
}

function isIsoTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = ISO_TIMESTAMP.exec(value);
  if (!match || Number.isNaN(Date.parse(value))) return false;
  const [
    ,
    yearText,
    monthText,
    dayText,
    hourText,
    minuteText,
    secondText,
    ,
    ,
    offsetHourText,
    offsetMinuteText,
  ] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const offsetHour = Number(offsetHourText || 0);
  const offsetMinute = Number(offsetMinuteText || 0);
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return false;
  if (offsetHour > 23 || offsetMinute > 59) return false;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthDays = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day >= 1 && day <= monthDays[month - 1];
}

function rejectSecrets(value: unknown, path = "evidence"): void {
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (/(mnemonic|seed|private.?key|secret|token)/i.test(key)) fail(`${path}.${key} is forbidden`);
    rejectSecrets(child, `${path}.${key}`);
  }
}

export function validate(input: Evidence): { status: "GO"; scenarios: number; roles: number } {
  rejectSecrets(input);
  if (input.schemaVersion !== 1) fail("schemaVersion must be 1");
  if (input.network !== "testnet") fail("network must be exactly testnet");
  if (typeof input.releaseCommit !== "string" || !COMMIT40.test(input.releaseCommit)) {
    fail("releaseCommit must be a full 40-character git commit");
  }

  const contracts = input.contracts;
  if (!contracts) fail("contracts are required");
  for (const name of ["master", "wallet", "defi", "timelock"] as const) {
    const record = contracts[name];
    if (!record) fail(`contracts.${name} is required`);
    address(record.address, `contracts.${name}.address`);
    hash(record.codeHash, `contracts.${name}.codeHash`);
    hash(record.stateInitHash, `contracts.${name}.stateInitHash`);
  }
  if (contracts.master.name !== CANONICAL_MASTER_TARGET) {
    fail(`contracts.master.name must be exactly ${CANONICAL_MASTER_TARGET}`);
  }

  const roles = input.roles;
  if (!roles) fail("roles are required");
  const normalizedRoles = ROLE_NAMES.map((name) => address(roles[name], `roles.${name}`));
  if (new Set(normalizedRoles).size !== normalizedRoles.length)
    fail("role addresses must be distinct");

  if (!Array.isArray(input.scenarios)) fail("scenarios must be an array");
  const byId = new Map<string, Scenario>();
  for (const scenario of input.scenarios) {
    if (
      !scenario ||
      typeof scenario.id !== "string" ||
      scenario.id.length === 0 ||
      byId.has(scenario.id)
    ) {
      fail("scenario ids must be present and unique");
    }
    if (!REQUIRED_SCENARIOS.some(([id]) => id === scenario.id)) {
      fail(`unexpected scenario ${scenario.id}`);
    }
    byId.set(scenario.id, scenario);
  }
  for (const [id, contract, category] of REQUIRED_SCENARIOS) {
    const scenario = byId.get(id);
    if (!scenario) fail(`missing required scenario ${id}`);
    if (scenario.contract !== contract || scenario.category !== category) {
      fail(`scenario ${id} has incorrect contract or category`);
    }
    if (scenario.status !== "PASS") fail(`scenario ${id} is not PASS`);
    if (typeof scenario.txHash !== "string" || !TX_HASH.test(scenario.txHash)) {
      fail(`scenario ${id} requires a transaction hash`);
    }
    if (typeof scenario.evidence !== "string" || scenario.evidence.trim() === "") {
      fail(`scenario ${id} requires an evidence reference`);
    }
    if (!isIsoTimestamp(scenario.observedAt)) {
      fail(`scenario ${id} requires an ISO observedAt timestamp`);
    }
  }

  const approvals = input.approvals;
  for (const name of ["securityReview", "keysVerified", "independentRehearsal"] as const) {
    if (approvals?.[name] !== true) fail(`approval ${name} must be true`);
  }
  return { status: "GO", scenarios: REQUIRED_SCENARIOS.length, roles: ROLE_NAMES.length };
}

if (process.argv[1]?.endsWith("testnet_rehearsal_check.ts")) {
  const file = process.argv[2];
  if (!file) fail("usage: tsx scripts/testnet_rehearsal_check.ts <evidence.json>");
  try {
    const result = validate(JSON.parse(readFileSync(file, "utf8")) as Evidence);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
