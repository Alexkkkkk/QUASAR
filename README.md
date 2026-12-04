# QUASAR — TON testnet deploy (Tact Counter)

## 1. Fund the wallet
Get testnet TON from faucet bot: https://t.me/testgiver_ton_bot
Send ~2 TON to the address printed by `npm run genwallet`.

## 2. Point blueprint at the wallet
Create `.env`:
```
BLUEPRINT_MNEMONIC=your 24 words here
BLUEPRINT_WALLET_VERSION=v4
```

## 3. Build & deploy
```
npm run build        # compiles Tact -> build/counter
npm run deploy       # deploys Counter to TON testnet
npm run increment    # sends Increment message
npm run balance      # wallet balance
```

Testnet API: https://testnet.toncenter.com  |  Explorer: https://testnet.tonscan.org
