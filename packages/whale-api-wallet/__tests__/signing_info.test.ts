import BigNumber from 'bignumber.js'
import { SIGHASH, OP_CODES } from '@defichain/jellyfish-transaction'
import { RegTest } from '@defichain/jellyfish-network'
import { HASH160, WIF } from '@defichain/jellyfish-crypto'
import { WalletClassic } from '@defichain/jellyfish-wallet-classic'
import { RpcApiError } from '@defichain/jellyfish-api-core'
import { rpc, WhaleApiClient, WhaleApiErrorType, WhaleApiException } from '@defichain/whale-api-client'
import { WhaleSigningInfoProvider, WhaleWalletAccount } from '../src'

function makeSigningInfo (overrides: Partial<rpc.SigningInfo> = {}): rpc.SigningInfo {
  const forkIdActive = overrides.forkid_active ?? false
  return {
    blocks: 100,
    next_block_height: 101,
    df25_height: 200,
    forkid_active: forkIdActive,
    dvm_sighash: forkIdActive
      ? {
          ALL: '0x41',
          NONE: '0x42',
          SINGLE: '0x43',
          ALL_ANYONECANPAY: '0xc1',
          NONE_ANYONECANPAY: '0xc2',
          SINGLE_ANYONECANPAY: '0xc3',
          fork_id: '0x004446'
        }
      : {
          ALL: '0x01',
          NONE: '0x02',
          SINGLE: '0x03',
          ALL_ANYONECANPAY: '0x81',
          NONE_ANYONECANPAY: '0x82',
          SINGLE_ANYONECANPAY: '0x83',
          fork_id: '0x000000'
        },
    ...overrides
  }
}

function makeMockClient (getSigningInfo: jest.Mock): WhaleApiClient {
  return {
    rpc: {
      getSigningInfo
    }
  } as unknown as WhaleApiClient
}

describe('WhaleSigningInfoProvider', () => {
  it('should parse pre-DF25 and post-DF25 signing info into SignOption', async () => {
    const mockGet = jest.fn()
      .mockResolvedValueOnce(makeSigningInfo({ blocks: 100, next_block_height: 101, df25_height: 200, forkid_active: false }))
      .mockResolvedValueOnce(makeSigningInfo({ blocks: 250, next_block_height: 251, df25_height: 200, forkid_active: true }))

    let clock = 1_000
    const provider = new WhaleSigningInfoProvider(makeMockClient(mockGet), {
      cacheTtlMs: 10_000,
      now: () => clock
    })

    const pre = await provider.getSigningOption()
    expect(pre).toStrictEqual({ sigHashType: SIGHASH.ALL, forkId: 0 })
    expect(mockGet).toHaveBeenCalledTimes(1)

    // Still cached within TTL
    clock += 5_000
    const cached = await provider.getSigningOption()
    expect(cached).toStrictEqual({ sigHashType: SIGHASH.ALL, forkId: 0 })
    expect(mockGet).toHaveBeenCalledTimes(1)

    // Expires after TTL
    clock += 6_000
    const post = await provider.getSigningOption()
    expect(post).toStrictEqual({ sigHashType: SIGHASH.ALL_FORKID, forkId: 0x004446 })
    expect(mockGet).toHaveBeenCalledTimes(2)
  })

  it('should bypass cache near df25_height boundary and react immediately to activation or reorg', async () => {
    const mockGet = jest.fn()
      // tip = 198, next = 199 (df25_height - 1, inside window)
      .mockResolvedValueOnce(makeSigningInfo({ blocks: 198, next_block_height: 199, df25_height: 200, forkid_active: false }))
      // tip = 199, next = 200 (activation!)
      .mockResolvedValueOnce(makeSigningInfo({ blocks: 199, next_block_height: 200, df25_height: 200, forkid_active: true }))
      // simulated reorg back to tip = 198, next = 199
      .mockResolvedValueOnce(makeSigningInfo({ blocks: 198, next_block_height: 199, df25_height: 200, forkid_active: false }))

    const clock = 1_000
    const provider = new WhaleSigningInfoProvider(makeMockClient(mockGet), {
      cacheTtlMs: 60_000,
      boundaryWindowBlocks: 5,
      now: () => clock
    })

    expect(await provider.getSigningOption()).toStrictEqual({ sigHashType: SIGHASH.ALL, forkId: 0 })
    expect(await provider.getSigningOption()).toStrictEqual({ sigHashType: SIGHASH.ALL_FORKID, forkId: 0x004446 })
    expect(await provider.getSigningOption()).toStrictEqual({ sigHashType: SIGHASH.ALL, forkId: 0 })
    expect(mockGet).toHaveBeenCalledTimes(3)
  })

  it('should refresh immediately when clearCache() is called', async () => {
    const mockGet = jest.fn()
      .mockResolvedValueOnce(makeSigningInfo({ blocks: 100, next_block_height: 101, df25_height: 200, forkid_active: false }))
      .mockResolvedValueOnce(makeSigningInfo({ blocks: 250, next_block_height: 251, df25_height: 200, forkid_active: true }))

    const provider = new WhaleSigningInfoProvider(makeMockClient(mockGet), {
      cacheTtlMs: 60_000,
      now: () => 1_000
    })

    expect(await provider.getSigningOption()).toStrictEqual({ sigHashType: SIGHASH.ALL, forkId: 0 })
    provider.clearCache()
    expect(await provider.getSigningOption()).toStrictEqual({ sigHashType: SIGHASH.ALL_FORKID, forkId: 0x004446 })
    expect(mockGet).toHaveBeenCalledTimes(2)
  })

  describe('legacy server fallback', () => {
    it('should fall back to SIGHASH.ALL on HTTP 404 NotFound', async () => {
      const mockGet = jest.fn().mockRejectedValue(new WhaleApiException({
        code: 404,
        type: WhaleApiErrorType.NotFound,
        at: Date.now(),
        message: 'Cannot POST /v0/mainnet/rpc/getsigninginfo'
      }))

      const provider = new WhaleSigningInfoProvider(makeMockClient(mockGet))
      expect(await provider.getSigningOption()).toStrictEqual({ sigHashType: SIGHASH.ALL, forkId: 0 })
    })

    it('should fall back to SIGHASH.ALL on HTTP 403 RPC method not whitelisted', async () => {
      const mockGet = jest.fn().mockRejectedValue(new WhaleApiException({
        code: 403,
        type: WhaleApiErrorType.Forbidden,
        at: Date.now(),
        message: 'RPC method not whitelisted'
      }))

      const provider = new WhaleSigningInfoProvider(makeMockClient(mockGet))
      expect(await provider.getSigningOption()).toStrictEqual({ sigHashType: SIGHASH.ALL, forkId: 0 })
    })

    it('should fall back to SIGHASH.ALL on RPC -32601 Method not found (WhaleApiException)', async () => {
      const mockGet = jest.fn().mockRejectedValue(new WhaleApiException({
        code: 400,
        type: WhaleApiErrorType.BadRequest,
        at: Date.now(),
        message: "RpcApiError: 'Method not found', code: -32601"
      }))

      const provider = new WhaleSigningInfoProvider(makeMockClient(mockGet))
      expect(await provider.getSigningOption()).toStrictEqual({ sigHashType: SIGHASH.ALL, forkId: 0 })
    })

    it('should fall back to SIGHASH.ALL on RpcApiError with code -32601', async () => {
      const mockGet = jest.fn().mockRejectedValue(new RpcApiError({
        code: -32601,
        message: 'Method not found',
        method: 'getsigninginfo'
      }))

      const provider = new WhaleSigningInfoProvider(makeMockClient(mockGet))
      expect(await provider.getSigningOption()).toStrictEqual({ sigHashType: SIGHASH.ALL, forkId: 0 })
    })
  })

  describe('strict error handling (no silent swallowing)', () => {
    it('should rethrow non-fallback HTTP 500 errors', async () => {
      const mockGet = jest.fn().mockRejectedValue(new WhaleApiException({
        code: 500,
        type: WhaleApiErrorType.UnknownError,
        at: Date.now(),
        message: 'Internal server error'
      }))

      const provider = new WhaleSigningInfoProvider(makeMockClient(mockGet))
      await expect(provider.getSigningOption()).rejects.toThrow('Internal server error')
    })

    it('should throw on malformed hex in dvm_sighash.ALL', async () => {
      const info = makeSigningInfo({ forkid_active: true })
      info.dvm_sighash.ALL = '0x41xyz'
      const provider = new WhaleSigningInfoProvider(makeMockClient(jest.fn().mockResolvedValue(info)))

      await expect(provider.getSigningOption()).rejects.toThrow(/Invalid signing info dvm_sighash\.ALL/)
    })

    it('should throw on out-of-range 24-bit fork_id', async () => {
      const info = makeSigningInfo({ forkid_active: true })
      info.dvm_sighash.fork_id = '0x1000000'
      const provider = new WhaleSigningInfoProvider(makeMockClient(jest.fn().mockResolvedValue(info)))

      await expect(provider.getSigningOption()).rejects.toThrow(/Invalid signing info dvm_sighash\.fork_id/)
    })

    it('should throw when non-zero fork_id is returned without SIGHASH_FORKID bit', async () => {
      const info = makeSigningInfo({ forkid_active: false })
      info.dvm_sighash.fork_id = '0x004446'
      const provider = new WhaleSigningInfoProvider(makeMockClient(jest.fn().mockResolvedValue(info)))

      await expect(provider.getSigningOption()).rejects.toThrow(/requires SIGHASH_FORKID/)
    })
  })
})

describe('WhaleWalletAccount.withTransactionBuilder()', () => {
  it('should automatically supply WhaleSigningInfoProvider to P2WPKHTransactionBuilder', async () => {
    const ellipticPair = WIF.asEllipticPair('cVbZ8ovhye9AoAHFsqobCf7LxbXDAECy9Kb8TZdfsDYMZGBUyCnm')
    const walletClassic = new WalletClassic(ellipticPair)

    const mockGetSigningInfo = jest.fn().mockResolvedValue(
      makeSigningInfo({ blocks: 200, next_block_height: 201, df25_height: 200, forkid_active: true })
    )

    const pubKeyHash = HASH160(await ellipticPair.publicKey())
    const scriptPubKeyHex = `0014${pubKeyHash.toString('hex')}`

    const mockClient = {
      rpc: {
        getSigningInfo: mockGetSigningInfo
      },
      fee: {
        estimate: jest.fn().mockResolvedValue(0.0001)
      },
      address: {
        listTransactionUnspent: jest.fn().mockResolvedValue([
          {
            vout: {
              txid: '11'.repeat(32),
              n: 0,
              value: '10.00000000',
              tokenId: 0
            },
            script: {
              hex: scriptPubKeyHex
            }
          }
        ])
      }
    } as unknown as WhaleApiClient

    const account = new WhaleWalletAccount(mockClient, walletClassic, RegTest)
    const builder = account.withTransactionBuilder()

    const changeScript = {
      stack: [OP_CODES.OP_0, OP_CODES.OP_PUSHDATA(pubKeyHash, 'little')]
    }
    const signedTx = await builder.utxo.send(new BigNumber('1'), changeScript, changeScript)

    expect(mockGetSigningInfo).toHaveBeenCalledTimes(1)
    expect(signedTx.witness.length).toStrictEqual(1)
    const sigScript = signedTx.witness[0].scripts[0]
    expect(sigScript.hex.endsWith('41')).toStrictEqual(true)
  })
})
