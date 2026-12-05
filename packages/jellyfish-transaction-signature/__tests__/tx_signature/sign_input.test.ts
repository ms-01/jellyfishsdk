import BigNumber from 'bignumber.js'
import { OP_CODES, OP_PUSHDATA, SIGHASH, Transaction, Vout } from '@defichain/jellyfish-transaction'
import { Elliptic, HASH160, SHA256 } from '@defichain/jellyfish-crypto'
import { TransactionSigner } from '../../src'

describe('sign single input', () => {
  const transaction: Transaction = {
    version: 0x00000004,
    vin: [
      {
        index: 0,
        script: {
          stack: []
        },
        sequence: 4294967278,
        txid: '9f96ade4b41d5433f4eda31e1738ec2b36f6e7d1420d94a6af99801a88f7f7ff'
      },
      {
        index: 1,
        script: {
          stack: []
        },
        sequence: 4294967295,
        txid: '8ac60eb9575db5b2d987e29f301b5b819ea83a5c6579d282d189cc04b8e151ef'
      }
    ],
    vout: [
      {
        value: new BigNumber('1.1234'),
        script: {
          stack: [
            OP_CODES.OP_DUP,
            OP_CODES.OP_HASH160,
            new OP_PUSHDATA(Buffer.from('8280b37df378db99f66f85c95a783a76ac7a6d59', 'hex'), 'little'),
            OP_CODES.OP_EQUALVERIFY,
            OP_CODES.OP_CHECKSIG
          ]
        },
        tokenId: 0x00
      },
      {
        value: new BigNumber('2.2345'),
        script: {
          stack: [
            OP_CODES.OP_DUP,
            OP_CODES.OP_HASH160,
            new OP_PUSHDATA(Buffer.from('3bde42dbee7e4dbe6a21b2d50ce2f0167faa8159', 'hex'), 'little'),
            OP_CODES.OP_EQUALVERIFY,
            OP_CODES.OP_CHECKSIG
          ]
        },
        tokenId: 0x00
      }
    ],
    lockTime: 0x00000011
  }
  const privateKey = Buffer.from('619c335025c7f4012e556c2a58b2506e30b8511b53ade95ea316fd8c3286feb9', 'hex')
  const publicKey = Buffer.from('025476c2e83188368da1ff3e292e7acafcdb3566bb0ad253f62fc70f07aeee6357', 'hex')
  const prevout: Vout = {
    script: {
      // 00141d0f172a0ecb48aee1be1f2687d2963ae33f71a1
      stack: [
        OP_CODES.OP_0,
        OP_CODES.OP_PUSHDATA(Buffer.from('1d0f172a0ecb48aee1be1f2687d2963ae33f71a1', 'hex'), 'little')
      ]
    },
    value: new BigNumber('6'),
    tokenId: 0x00
  }
  const keyPair = Elliptic.fromPrivKey(privateKey)

  it('should sign single input', async () => {
    const witness = await TransactionSigner.signInput(transaction, 1, {
      prevout: prevout,
      publicKey: async () => await keyPair.publicKey(),
      sign: async (hash) => await keyPair.sign(hash)
    }, SIGHASH.ALL)

    expect(witness.scripts.length).toStrictEqual(2)
    expect(witness.scripts[0].hex).toStrictEqual(
      '30440220529a7ad524c004d68dc331cc2a5c339051da00d73c49cca28661eb1e44f73ad002200ac99a3fec7030528839ac33f7870c462d542d57662ae3f79966a997a0e9115a01'
    )
    expect(witness.scripts[1].hex).toStrictEqual(
      '025476c2e83188368da1ff3e292e7acafcdb3566bb0ad253f62fc70f07aeee6357'
    )
  })

  it('should sign with same witnessScript getting the same signature', async () => {
    const witness = await TransactionSigner.signInput(transaction, 1, {
      prevout: prevout,
      publicKey: async () => await keyPair.publicKey(),
      sign: async (hash) => await keyPair.sign(hash),
      witnessScript: {
        stack: [
          OP_CODES.OP_DUP,
          OP_CODES.OP_HASH160,
          OP_CODES.OP_PUSHDATA(HASH160(publicKey), 'little'),
          OP_CODES.OP_EQUALVERIFY,
          OP_CODES.OP_CHECKSIG
        ]
      }
    }, SIGHASH.ALL)

    expect(witness.scripts.length).toStrictEqual(2)
    expect(witness.scripts[0].hex).toStrictEqual(
      '30440220529a7ad524c004d68dc331cc2a5c339051da00d73c49cca28661eb1e44f73ad002200ac99a3fec7030528839ac33f7870c462d542d57662ae3f79966a997a0e9115a01'
    )
    expect(witness.scripts[1].hex).toStrictEqual(
      '025476c2e83188368da1ff3e292e7acafcdb3566bb0ad253f62fc70f07aeee6357'
    )
  })

  it('should sign with different witness script getting different signature', async () => {
    const witness = await TransactionSigner.signInput(transaction, 1, {
      prevout: prevout,
      publicKey: async () => await keyPair.publicKey(),
      sign: async (hash) => await keyPair.sign(hash),
      witnessScript: {
        stack: [
          OP_CODES.OP_DUP,
          OP_CODES.OP_HASH160,
          OP_CODES.OP_PUSHDATA(SHA256(publicKey), 'little'),
          OP_CODES.OP_EQUALVERIFY,
          OP_CODES.OP_CHECKSIG
        ]
      }
    }, SIGHASH.ALL)

    expect(witness.scripts.length).toStrictEqual(2)
    expect(witness.scripts[0].hex).not.toStrictEqual(
      '304402203609e17b84f6a7d30c80bfa610b5b4542f32a8a0d5447a12fb1366d7f01cc44a0220573a954c4518331561406f90300e8f3358f51928d43c212a8caed02de67eebee01'
    )
    expect(witness.scripts[1].hex).toStrictEqual(
      '025476c2e83188368da1ff3e292e7acafcdb3566bb0ad253f62fc70f07aeee6357'
    )
  })

  it('should fail as P2WSH cannot be guessed', async () => {
    return await expect(TransactionSigner.signInput(transaction, 1, {
      prevout: {
        script: {
          stack: [
            OP_CODES.OP_0,
            OP_CODES.OP_PUSHDATA(Buffer.from('1d1a0ecb48aee1be1f2687d2963ae33f77d2963ae33f71a187d2963ae33f71a1', 'hex'), 'little')
          ]
        },
        value: new BigNumber('6'),
        tokenId: 0x00
      },
      publicKey: async () => await keyPair.publicKey(),
      sign: async (hash) => await keyPair.sign(hash)
    }, SIGHASH.ALL))
      .rejects.toThrow('witnessScript required, only P2WPKH can be guessed')
  })

  it('should fail as isV0P2WPKH cannot match provided prevout ', async () => {
    return await expect(TransactionSigner.signInput(transaction, 1, {
      prevout: {
        script: {
          stack: [
            OP_CODES.OP_0,
            // hash is invalid
            OP_CODES.OP_PUSHDATA(Buffer.from('1d0f172a0ecb48aee1be1f2687d2963ae33f71a0', 'hex'), 'little')
          ]
        },
        value: new BigNumber('6'),
        tokenId: 0x00
      },
      publicKey: async () => await keyPair.publicKey(),
      sign: async (hash) => await keyPair.sign(hash)
    }, SIGHASH.ALL))
      .rejects.toThrow('invalid input option - attempting to sign a mismatch vout and publicKey is not allowed')
  })

  describe('BIP 143 SIGHASH and SIGHASH_FORKID (defid SignatureHash vectors)', () => {
    const DF25_FORK_ID = 0x004446

    // Expected signatures cross-verified bit-for-bit against defid signrawtransactionwithkey
    // (SignatureHash with DF25_FORK_ID = 0x004446 for FORKID variants).
    const vectors: Array<{ name: string, sigHashType: SIGHASH, forkId: number, expectedSig: string }> = [
      {
        name: 'ALL (0x01)',
        sigHashType: SIGHASH.ALL,
        forkId: 0,
        expectedSig: '30440220529a7ad524c004d68dc331cc2a5c339051da00d73c49cca28661eb1e44f73ad002200ac99a3fec7030528839ac33f7870c462d542d57662ae3f79966a997a0e9115a01'
      },
      {
        name: 'NONE (0x02)',
        sigHashType: SIGHASH.NONE,
        forkId: 0,
        expectedSig: '304402203531033832ed8fff6eb45da9e079de4e632c611eb130b29e7a3c4a16dbca6df102206a674d8e49f84ecc2f79ca63a7f01d3df3f47f4bc6ee15029dfddb8ce5fa594102'
      },
      {
        name: 'SINGLE (0x03)',
        sigHashType: SIGHASH.SINGLE,
        forkId: 0,
        expectedSig: '3044022039dc4166eff1aeb822f63286deb70969a076ee383d24cda1ca9e131fd3ac7bd602203ae83d03dc03c9180eb1dd1a25b5905ba2094ec20a20bb18d0cf60bcff103ed803'
      },
      {
        name: 'ALL_ANYONECANPAY (0x81)',
        sigHashType: SIGHASH.ALL_ANYONECANPAY,
        forkId: 0,
        expectedSig: '3044022067b497cbcc73af428f024d79543a56eafc760f9b8fff70509880710ffb50e4be0220050d12b52d3952b7b0f6f11ed56c7dfd234e094ab1e3d348915c45919441df5981'
      },
      {
        name: 'NONE_ANYONECANPAY (0x82)',
        sigHashType: SIGHASH.NONE_ANYONECANPAY,
        forkId: 0,
        expectedSig: '304402202226fe232c02f716bc1a592f4946d4821fdf9aa0dc59a14cdc71746f6f7a9d2602200ea0ae5b67834bad9d0a9bdad097d21a43c32ea03537393d6d2d07e85b3aea9b82'
      },
      {
        name: 'SINGLE_ANYONECANPAY (0x83)',
        sigHashType: SIGHASH.SINGLE_ANYONECANPAY,
        forkId: 0,
        expectedSig: '304402205c91dba641732ad00d2c5c53f03153672fe3451271f553cacbbf3a0dc0a4316f022019688d6438f5f0b69ea0186032d91e018ce87b78f0d60106f301aaaff79f3b2983'
      },
      {
        name: 'ALL_FORKID (0x41, DF25_FORK_ID)',
        sigHashType: SIGHASH.ALL_FORKID,
        forkId: DF25_FORK_ID,
        expectedSig: '3044022071ba0816c0dd21b4c61171948c308c3780ce9123b360f8c4f4f519be7c1209e802207903a7c3bf2f02a9df7e61bb0fab0c40929e4403c0db055f32dfdc95eafab5e041'
      },
      {
        name: 'NONE_FORKID (0x42, DF25_FORK_ID)',
        sigHashType: SIGHASH.NONE_FORKID,
        forkId: DF25_FORK_ID,
        expectedSig: '304402201337d33d89eb5dfb9428796ae843d6a3c562cb5f716bb5c3783a7abe6ade990c02207a22b256a635728b9592397eff794cccab2f81b547d60b841bd40392db17dea642'
      },
      {
        name: 'SINGLE_FORKID (0x43, DF25_FORK_ID)',
        sigHashType: SIGHASH.SINGLE_FORKID,
        forkId: DF25_FORK_ID,
        expectedSig: '30440220159d19bdb6d24882a4be469f476e151dc5e80d78974b777aac10016e24ae192e02202d2c501a5414a6025985c488dc4461b046f009653b75cb5d0adb805618f5054643'
      },
      {
        name: 'ALL_FORKID_ANYONECANPAY (0xc1, DF25_FORK_ID)',
        sigHashType: SIGHASH.ALL_FORKID_ANYONECANPAY,
        forkId: DF25_FORK_ID,
        expectedSig: '3044022019485d7c221e8334f1c23a073c0ed9317eea4eceb53bfcfe22b9afd604db6359022069dbb0d9feec3cc7bba6f093d01ec1111a5a2a856e5cba548ec92c75a3859693c1'
      },
      {
        name: 'NONE_FORKID_ANYONECANPAY (0xc2, DF25_FORK_ID)',
        sigHashType: SIGHASH.NONE_FORKID_ANYONECANPAY,
        forkId: DF25_FORK_ID,
        expectedSig: '3044022079d9528962298a3c668b8c4cc824d25828d50ade58e7492f1a861ea2f7836efe02203a5c40396e091e0dcf82d7478969bb32ee4e3cb4f097dcfbfd00ed9b14d6eca2c2'
      },
      {
        name: 'SINGLE_FORKID_ANYONECANPAY (0xc3, DF25_FORK_ID)',
        sigHashType: SIGHASH.SINGLE_FORKID_ANYONECANPAY,
        forkId: DF25_FORK_ID,
        expectedSig: '30440220745b6950ee9d04479f441f9e14548ae6a4032609afa82b075c5995884a3cbf6802205635a5e8381bc349d40caa6e364c293313cb7b9470f36bb8130a3b0c590839a7c3'
      }
    ]

    it.each(vectors)('should match defid SignatureHash vector for $name', async ({ sigHashType, forkId, expectedSig }) => {
      const witness = await TransactionSigner.signInput(transaction, 1, {
        prevout: prevout,
        publicKey: async () => await keyPair.publicKey(),
        sign: async (hash) => await keyPair.sign(hash)
      }, sigHashType, forkId)

      expect(witness.scripts.length).toStrictEqual(2)
      expect(witness.scripts[0].hex).toStrictEqual(expectedSig)
      // Verify strictly 1-byte sighash suffix (forkId is never appended to witness signature)
      expect(witness.scripts[0].hex.slice(-2)).toStrictEqual((sigHashType & 0xff).toString(16).padStart(2, '0'))
      expect(witness.scripts[1].hex).toStrictEqual(publicKey.toString('hex'))
    })

    it('should handle SIGHASH_SINGLE when input index >= vout.length (zero hashOutputs)', async () => {
      const singleOutTx: Transaction = {
        ...transaction,
        vout: [transaction.vout[0]]
      }
      const witness = await TransactionSigner.signInput(singleOutTx, 1, {
        prevout: prevout,
        publicKey: async () => await keyPair.publicKey(),
        sign: async (hash) => await keyPair.sign(hash)
      }, SIGHASH.SINGLE_FORKID, DF25_FORK_ID)

      expect(witness.scripts.length).toStrictEqual(2)
      expect(witness.scripts[0].hex.slice(-2)).toStrictEqual('43')
    })

    it('should support boundary 24-bit forkId = 0xffffff without signed 32-bit overflow', async () => {
      const witnessMax = await TransactionSigner.signInput(transaction, 1, {
        prevout: prevout,
        publicKey: async () => await keyPair.publicKey(),
        sign: async (hash) => await keyPair.sign(hash)
      }, SIGHASH.ALL_FORKID, 0xffffff)

      const witnessZero = await TransactionSigner.signInput(transaction, 1, {
        prevout: prevout,
        publicKey: async () => await keyPair.publicKey(),
        sign: async (hash) => await keyPair.sign(hash)
      }, SIGHASH.ALL_FORKID, 0)

      expect(witnessMax.scripts[0].hex.slice(-2)).toStrictEqual('41')
      expect(witnessMax.scripts[0].hex).not.toStrictEqual(witnessZero.scripts[0].hex)
    })

    it.each([
      { label: 'bare SIGHASH.ANYONECANPAY (0x80)', sigHashType: SIGHASH.ANYONECANPAY, forkId: 0, msg: 'unsupported sigHashType' },
      { label: 'bare SIGHASH.FORKID (0x40)', sigHashType: SIGHASH.FORKID, forkId: 0, msg: 'unsupported sigHashType' },
      { label: '0xc0 (FORKID | ANYONECANPAY without base)', sigHashType: 0xc0 as SIGHASH, forkId: 0, msg: 'unsupported sigHashType' },
      { label: '0x00', sigHashType: 0x00 as SIGHASH, forkId: 0, msg: 'unsupported sigHashType' },
      { label: '0x04', sigHashType: 0x04 as SIGHASH, forkId: 0, msg: 'unsupported sigHashType' },
      { label: '0x21 (undefined flag bit)', sigHashType: 0x21 as SIGHASH, forkId: 0, msg: 'unsupported sigHashType' },
      { label: 'sigHashType > 0xff', sigHashType: 0x141 as SIGHASH, forkId: 0, msg: 'invalid sigHashType' },
      { label: 'negative forkId', sigHashType: SIGHASH.ALL_FORKID, forkId: -1, msg: 'invalid forkId' },
      { label: 'forkId > 0xffffff', sigHashType: SIGHASH.ALL_FORKID, forkId: 0x1000000, msg: 'invalid forkId' },
      { label: 'non-integer forkId', sigHashType: SIGHASH.ALL_FORKID, forkId: 1.5, msg: 'invalid forkId' },
      { label: 'NaN forkId', sigHashType: SIGHASH.ALL_FORKID, forkId: Number.NaN, msg: 'invalid forkId' },
      { label: 'non-zero forkId without SIGHASH.FORKID', sigHashType: SIGHASH.ALL, forkId: DF25_FORK_ID, msg: 'non-zero forkId requires SIGHASH.FORKID' }
    ])('should reject $label', async ({ sigHashType, forkId, msg }) => {
      await expect(TransactionSigner.signInput(transaction, 1, {
        prevout: prevout,
        publicKey: async () => await keyPair.publicKey(),
        sign: async (hash) => await keyPair.sign(hash)
      }, sigHashType, forkId)).rejects.toThrow(msg)
    })
  })
})
