import BigNumber from 'bignumber.js'
import { Elliptic, HASH160 } from '@defichain/jellyfish-crypto'
import { RegTest } from '@defichain/jellyfish-network'
import { OP_CODES, Script, SIGHASH } from '@defichain/jellyfish-transaction'
import { SignOption, TransactionSigner } from '@defichain/jellyfish-transaction-signature'
import {
  EllipticPairProvider,
  FeeRateProvider,
  P2WPKHTransactionBuilder,
  Prevout,
  PrevoutProvider,
  SigningInfoProvider
} from '../src'
import { TxnBuilderError, TxnBuilderErrorType } from '../src/txn/txn_builder_error'

describe('P2WPKHTransactionBuilder SigningInfoProvider', () => {
  const privateKey = Buffer.from('619c335025c7f4012e556c2a58b2506e30b8511b53ade95ea316fd8c3286feb9', 'hex')
  const keyPair = Elliptic.fromPrivKey(privateKey)
  const DF25_FORK_ID = 0x004446

  let ownerScript: Script
  let prevout: Prevout
  let feeProvider: FeeRateProvider
  let prevoutProvider: PrevoutProvider
  let ellipticPairProvider: EllipticPairProvider

  beforeAll(async () => {
    const pubKey = await keyPair.publicKey()
    ownerScript = {
      stack: [
        OP_CODES.OP_0,
        OP_CODES.OP_PUSHDATA(HASH160(pubKey), 'little')
      ]
    }
    prevout = {
      txid: '9f96ade4b41d5433f4eda31e1738ec2b36f6e7d1420d94a6af99801a88f7f7ff',
      vout: 0,
      value: new BigNumber('10'),
      script: ownerScript,
      tokenId: 0x00
    }
    feeProvider = {
      estimate: async () => new BigNumber('0.00005000')
    }
    prevoutProvider = {
      all: async () => [prevout],
      collect: async () => [prevout]
    }
    ellipticPairProvider = {
      get: () => keyPair
    }
  })

  it('should propagate signingInfoProvider to all 11 sub-builders', () => {
    const signingInfoProvider: SigningInfoProvider = {
      getSigningOption: async () => ({ sigHashType: SIGHASH.ALL_FORKID, forkId: DF25_FORK_ID })
    }
    const builder = new P2WPKHTransactionBuilder(
      feeProvider,
      prevoutProvider,
      ellipticPairProvider,
      RegTest,
      signingInfoProvider
    )

    expect(builder.dex.signingInfoProvider).toBe(signingInfoProvider)
    expect(builder.utxo.signingInfoProvider).toBe(signingInfoProvider)
    expect(builder.account.signingInfoProvider).toBe(signingInfoProvider)
    expect(builder.liqPool.signingInfoProvider).toBe(signingInfoProvider)
    expect(builder.oracles.signingInfoProvider).toBe(signingInfoProvider)
    expect(builder.governance.signingInfoProvider).toBe(signingInfoProvider)
    expect(builder.icxorderbook.signingInfoProvider).toBe(signingInfoProvider)
    expect(builder.masternode.signingInfoProvider).toBe(signingInfoProvider)
    expect(builder.loans.signingInfoProvider).toBe(signingInfoProvider)
    expect(builder.vault.signingInfoProvider).toBe(signingInfoProvider)
    expect(builder.tokens.signingInfoProvider).toBe(signingInfoProvider)
  })

  it('should default to legacy SIGHASH.ALL (0x01) when signingInfoProvider is omitted', async () => {
    const builder = new P2WPKHTransactionBuilder(
      feeProvider,
      prevoutProvider,
      ellipticPairProvider,
      RegTest
    )

    const utxoTx = await builder.utxo.send(new BigNumber('1'), ownerScript, ownerScript)
    expect(utxoTx.witness[0].scripts[0].hex.slice(-2)).toStrictEqual('01')

    const accountTx = await builder.account.accountToAccount({
      from: ownerScript,
      to: [{ script: ownerScript, balances: [{ token: 0, amount: new BigNumber('1') }] }]
    }, ownerScript)
    expect(accountTx.witness[0].scripts[0].hex.slice(-2)).toStrictEqual('01')
  })

  it('should sign utxo, dex, and account transactions with SigningInfoProvider option', async () => {
    const signOption: SignOption = {
      sigHashType: SIGHASH.ALL_FORKID,
      forkId: DF25_FORK_ID
    }
    const signingInfoProvider: SigningInfoProvider = {
      getSigningOption: async () => signOption
    }
    const legacyBuilder = new P2WPKHTransactionBuilder(
      feeProvider,
      prevoutProvider,
      ellipticPairProvider,
      RegTest
    )
    const forkIdBuilder = new P2WPKHTransactionBuilder(
      feeProvider,
      prevoutProvider,
      ellipticPairProvider,
      RegTest,
      signingInfoProvider
    )

    // UTXO sub-builder
    const legacyUtxo = await legacyBuilder.utxo.send(new BigNumber('1'), ownerScript, ownerScript)
    const forkIdUtxo = await forkIdBuilder.utxo.send(new BigNumber('1'), ownerScript, ownerScript)
    const expectedUtxo = await TransactionSigner.signPrevoutsWithEllipticPairs(forkIdUtxo, [prevout], [keyPair], signOption)
    expect(forkIdUtxo.witness[0].scripts[0].hex.slice(-2)).toStrictEqual('41')
    expect(forkIdUtxo.witness[0].scripts[0].hex).toStrictEqual(expectedUtxo.witness[0].scripts[0].hex)
    expect(forkIdUtxo.witness[0].scripts[0].hex).not.toStrictEqual(legacyUtxo.witness[0].scripts[0].hex)

    // DEX sub-builder (DfTx via createDeFiTx)
    const forkIdDex = await forkIdBuilder.dex.poolSwap({
      fromScript: ownerScript,
      fromTokenId: 0,
      fromAmount: new BigNumber('1'),
      toScript: ownerScript,
      toTokenId: 1,
      maxPrice: new BigNumber('10')
    }, ownerScript)
    const expectedDex = await TransactionSigner.signPrevoutsWithEllipticPairs(forkIdDex, [prevout], [keyPair], signOption)
    expect(forkIdDex.witness[0].scripts[0].hex.slice(-2)).toStrictEqual('41')
    expect(forkIdDex.witness[0].scripts[0].hex).toStrictEqual(expectedDex.witness[0].scripts[0].hex)

    // Account sub-builder (DfTx via createDeFiTx)
    const forkIdAccount = await forkIdBuilder.account.accountToAccount({
      from: ownerScript,
      to: [{ script: ownerScript, balances: [{ token: 0, amount: new BigNumber('1') }] }]
    }, ownerScript)
    const expectedAccount = await TransactionSigner.signPrevoutsWithEllipticPairs(forkIdAccount, [prevout], [keyPair], signOption)
    expect(forkIdAccount.witness[0].scripts[0].hex.slice(-2)).toStrictEqual('41')
    expect(forkIdAccount.witness[0].scripts[0].hex).toStrictEqual(expectedAccount.witness[0].scripts[0].hex)
  })

  it('should wrap SigningInfoProvider errors in TxnBuilderError(SIGN_TRANSACTION_ERROR)', async () => {
    const failingProvider: SigningInfoProvider = {
      getSigningOption: async () => {
        throw new Error('provider unavailable')
      }
    }
    const builder = new P2WPKHTransactionBuilder(
      feeProvider,
      prevoutProvider,
      ellipticPairProvider,
      RegTest,
      failingProvider
    )

    await expect(builder.utxo.send(new BigNumber('1'), ownerScript, ownerScript))
      .rejects.toThrow(TxnBuilderError)
    await expect(builder.utxo.send(new BigNumber('1'), ownerScript, ownerScript))
      .rejects.toMatchObject({ type: TxnBuilderErrorType.SIGN_TRANSACTION_ERROR })
  })
})
