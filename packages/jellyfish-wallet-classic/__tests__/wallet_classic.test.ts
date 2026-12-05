import { Bech32, Elliptic, HASH160, WIF } from '@defichain/jellyfish-crypto'
import { BigNumber } from 'bignumber.js'
import { RegTestFoundationKeys, MainNet } from '@defichain/jellyfish-network'
import { OP_CODES, SIGHASH, Transaction, Vout } from '@defichain/jellyfish-transaction'
import { TransactionSigner } from '@defichain/jellyfish-transaction-signature'
import { WalletClassic } from '../src'

describe('WalletClassic', () => {
  let wallet: WalletClassic

  beforeAll(() => {
    const privKey = RegTestFoundationKeys[RegTestFoundationKeys.length - 1].owner.privKey
    wallet = new WalletClassic(WIF.asEllipticPair(privKey))
  })

  it('should get public key', async () => {
    const pubKey = await wallet.publicKey()
    expect(pubKey.length).toStrictEqual(33)
    expect(pubKey.toString('hex')).toStrictEqual('022b60b1d1ec292c4de571baaf9a776137fac1b69da89e9a4274880aa71b9d4890')
  })

  it('should get uncompressed public key', async () => {
    const pubKeyUncompressed = await wallet.publicKeyUncompressed()
    expect(pubKeyUncompressed.length).toStrictEqual(65)
    expect(pubKeyUncompressed.toString('hex')).toStrictEqual('042b60b1d1ec292c4de571baaf9a776137fac1b69da89e9a4274880aa71b9d48901a01f4fb3f75e75ce118335fdd452b0638bc108981766a79c5f2b1d7b3ac558e')
  })

  it('should get private key', async () => {
    const privKey = await wallet.privateKey()
    expect(privKey.length).toStrictEqual(32)
    expect(privKey.toString('hex')).toStrictEqual('cf057c882aaa83a1461881812e9f1e9c7656e988a0847c2fbfb5b78bc7cdef5d')
  })

  it('should sign and verify', async () => {
    const hash = Buffer.from('e9071e75e25b8a1e298a72f0d2e9f4f95a0f5cdf86a533cda597eb402ed13b3a', 'hex')

    const signature = await wallet.sign(hash)
    expect(signature.toString('hex')).toStrictEqual('304402201832b770f7c0d8a124ab60552350c4347609dcd369c0cb39771300457a1abf4f022026da1f4bfeaf46c57ef230166ecd5b425d656c6321842cbcce98a54bec2153a9')

    const valid = await wallet.verify(hash, signature)
    expect(valid).toStrictEqual(true)
  })

  it('should sign transaction and fail because invalid', async () => {
    return await expect(async () => await wallet.signTx({
      version: 0,
      vin: [],
      vout: [],
      lockTime: 0
    }, [{
      value: new BigNumber(0),
      script: { stack: [] },
      tokenId: 0
    }])
    ).rejects.toThrow()
  })

  it('should default to SIGHASH.ALL and support SignOption with SIGHASH.ALL_FORKID on signTx', async () => {
    const script = {
      stack: [
        OP_CODES.OP_0,
        OP_CODES.OP_PUSHDATA(HASH160(await wallet.publicKey()), 'little')
      ]
    }
    const txn: Transaction = {
      version: 4,
      vin: [{
        txid: '9f96ade4b41d5433f4eda31e1738ec2b36f6e7d1420d94a6af99801a88f7f7ff',
        index: 0,
        script: { stack: [] },
        sequence: 0xffffffff
      }],
      vout: [{
        value: new BigNumber('5.98'),
        script,
        tokenId: 0
      }],
      lockTime: 0
    }
    const prevout: Vout = {
      value: new BigNumber('6'),
      script,
      tokenId: 0
    }

    const legacy = await wallet.signTx(txn, [prevout])
    expect(legacy.witness[0].scripts[0].hex.slice(-2)).toStrictEqual('01')

    const forkIdOption = { sigHashType: SIGHASH.ALL_FORKID, forkId: 0x004446 }
    const postDf25 = await wallet.signTx(txn, [prevout], forkIdOption)
    const expected = await TransactionSigner.signPrevoutsWithEllipticPairs(txn, [prevout], [wallet], forkIdOption)

    expect(postDf25.witness[0].scripts[0].hex.slice(-2)).toStrictEqual('41')
    expect(postDf25.witness[0].scripts[0].hex).toStrictEqual(expected.witness[0].scripts[0].hex)
    expect(postDf25.witness[0].scripts[0].hex).not.toStrictEqual(legacy.witness[0].scripts[0].hex)
  })
})

describe('WalletClassic: Random on MainNet', () => {
  let wallet: WalletClassic

  beforeAll(() => {
    wallet = new WalletClassic(Elliptic.random())
  })

  it('should get bech32 address', async function () {
    const pubKey = await wallet.publicKey()
    expect(pubKey.length).toStrictEqual(33)

    const bech32Address = Bech32.fromPubKey(pubKey, MainNet.bech32.hrp)
    console.log(bech32Address)
  })

  it('should get WIF', async function () {
    const privKey = await wallet.privateKey()
    expect(privKey.length).toStrictEqual(32)

    console.log(WIF.encode(MainNet.wifPrefix, privKey))
  })
})
