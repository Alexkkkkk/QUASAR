# Deployment research notes

- TON external message format and deployment StateInit: https://docs.ton.org/foundations/messages/external-in
- TON deploy message and StateInit structure: https://docs.ton.org/foundations/messages/deploy
- TON message limits: https://docs.ton.org/foundations/limits
  - max_size: 65535 bytes for external messages
  - max_msg_bits: 2097152 bits
  - max_msg_cells: 8192 cells
- Tolk message sending and StateInit deployment: https://docs.ton.org/tolk/features/message-sending
  - `createMessage({ dest: { stateInit: ... } })` attaches StateInit
  - empty body may be omitted
- TON on-chain libraries: https://docs.ton.org/contracts/techniques/using-on-chain-libraries
  - a full contract code can be a library reference, reducing deploy payload
  - ordinary accounts currently cannot publish/change libraries on mainnet/testnet
- Acton on-chain libraries: https://ton-blockchain.github.io/acton/docs/libraries
  - `acton library publish` exists, but docs state only special masterchain accounts can publish libraries on mainnet/testnet

Observed repository facts:
- `tolk/build/synchronized/boc/QuasarMaster.boc` was 124728 bytes.
- Broadcast failed before acceptance with `external message too large, rejecting`, including after removing extra Deploy body.
- Local QuasarMaster legacy checks passed: 112 Tolk tests.
- A compact `QuasarMasterCore` contract is being added for new deployment, preserving TEP-74/TEP-89 plus mint/burn and ownership basics; legacy QuasarMaster remains for migration.
