/// Generates a FRESH testnet-only wallet. Print and back up the mnemonic.
import { mnemonicNew, mnemonicToWalletKey } from '@ton/crypto';
import { WalletContractV4 } from '@ton/ton';
import * as fs from 'fs';

export async function genWallet() {
    const mnemonics = await mnemonicNew(24);
    const keyPair = await mnemonicToWalletKey(mnemonics);
    const wallet = WalletContractV4.create({ publicKey: keyPair.publicKey, workchain: 0 });
    const addr = wallet.address.toString({ url: false });
    fs.writeFileSync('keys/testnet-wallet.txt',
        `TESTNET-ONLY WALLET (Tact Counter deploy)\nAddress: ${addr}\nMnemonic: ${mnemonics.join(' ')}\n`);
    console.log('Address:', addr);
    console.log('Mnemonic:', mnemonics.join(' '));
}
