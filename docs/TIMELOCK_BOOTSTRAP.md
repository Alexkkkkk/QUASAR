# QUASAR Timelock bootstrap

## Why targets are not in StateInit

The Timelock address is derived from its initial code and data. A fresh MasterCore must use the Timelock address as its owner, so embedding the MasterCore address in the Timelock's initial data creates a cycle:

- Timelock address depends on Timelock StateInit.
- MasterCore address depends on its owner, which must be the Timelock address.
- Timelock StateInit would then need the not-yet-known MasterCore address.

TON documents the same pattern for dependent Jetton wallet addresses: calculate the dependent address after deployment and set it through a one-time owner-authorized message. QUASAR adapts that pattern to bind both managed targets atomically.

Reference: https://github.com/ton-blockchain/docs/blob/main/content/contracts/techniques/on-chain-jetton-processing.mdx

## Fresh testnet deployment order

1. Choose a governance admin address distinct from the deployment wallet. For mainnet, use a properly configured multisig/governance controller, not a deployer EOA.
2. Deploy QuasarAdminTimelock with ADMIN_ADDRESS and MIN_DELAY >= 259200. The deployment script writes zero to both target slots, so the resulting address is deterministic without knowing MasterCore or DeFi addresses.
3. Deploy a fresh QuasarMasterCore with OWNER_ADDRESS set to the Timelock address. When broadcasting with an owner override, also set CONFIRM_OWNER_ADDRESS to the exact same address. Pin STATEINIT_TIME for reproducible StateInit.
4. Deploy DeFi with its initial owner set to the Timelock address, or use its existing ProposePoolOwner / AcceptPoolOwner flow for an already deployed compatible DeFi instance.
5. Before binding, independently read the deployed contracts and verify:
   - MasterCore get_jetton_data().adminAddress equals the Timelock address.
   - DeFi owner() equals the Timelock address.
   - All three addresses are on the intended testnet and the deployed code/artifact hashes match the reviewed release.
6. Send BindManagedTargets { master, defi } from the Timelock admin. The contract stores both addresses in one transaction. Binding is permanent and cannot be repeated.
7. Verify get_master() and get_defi() return the exact intended addresses. Then run the real queue → minimum-delay → execute rehearsal and verify the target observes the Timelock as msg.sender.

The bind-admin-timelock-targets-testnet.tolk helper is for an EOA testnet admin wallet. It requires OWNERSHIP_VERIFIED=true as an explicit operator attestation and checks that the Timelock and target accounts exist. It does not query target owner getters itself. A multisig admin must submit the same BindManagedTargets message through its multisig interface instead.

## Existing deployments and migration

- Existing MasterCore instances do not gain owner-transfer support by deploying new code. The current compact Core has no owner-transfer handler. A fresh Core deployment is required for Timelock ownership.
- Existing DeFi may use its delayed two-step ownership transfer if its deployed code supports the documented opcodes.
- Do not claim the old Core has been disabled or migrated. Track its remaining mint authority and any required token/accounting migration separately.
- A storage/StateInit change creates a new contract address; it is not an in-place upgrade.

## Safety gates

- The Timelock minimum delay remains at least 72 hours.
- Queue and execute are rejected until both targets are bound.
- The admin-only binding is one-shot, atomic, nonzero, distinct, and rejects the Timelock's own address.
- No deployment or broadcast is implied by these scripts or docs.
- Mainnet remains NO-GO until the independent release gates in docs/RELEASE_GATES_STATUS.md, including Timelock authority wiring and signed evidence, are actually satisfied.
