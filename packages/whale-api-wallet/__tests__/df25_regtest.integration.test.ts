import { spawn, ChildProcess } from 'child_process'
import * as fs from 'fs'
import * as net from 'net'
import * as os from 'os'
import * as path from 'path'
import BigNumber from 'bignumber.js'
import { SmartBuffer } from 'smart-buffer'
import { Elliptic, HASH160, WIF } from '@defichain/jellyfish-crypto'
import { RegTest } from '@defichain/jellyfish-network'
import { CTransactionSegWit, OP_CODES, TransactionSegWit } from '@defichain/jellyfish-transaction'
import { P2WPKHTransactionBuilder } from '@defichain/jellyfish-transaction-builder'
import { WalletClassic } from '@defichain/jellyfish-wallet-classic'
import { rawtx } from '@defichain/jellyfish-api-core'
import { JsonRpcClient } from '@defichain/jellyfish-api-jsonrpc'
import { WhaleApiClient } from '@defichain/whale-api-client'
import { WhaleFeeRateProvider, WhalePrevoutProvider, WhaleWalletAccount } from '../src'

const DEFID_BIN = process.env.DEFID_BIN
const describeIfDefid = DEFID_BIN !== undefined && DEFID_BIN.length > 0 ? describe : describe.skip

const DF25_HEIGHT = 120
const TEST_WIF = 'cVbZ8ovhye9AoAHFsqobCf7LxbXDAECy9Kb8TZdfsDYMZGBUyCnm'
const GENESIS_MN_OPERATOR = 'mswsMVsyGMj1FzDMbbxw2QW3KvQAv2FKiy'
const GENESIS_MN_OPERATOR_WIF = 'cPGEaz8AGiM71NGMRybbCqFNRcuUhg3uGvyY4TFE1BZC26EW2PkC'

async function getFreePort (): Promise<number> {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      if (addr === null || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to allocate TCP port')))
        return
      }
      const port = addr.port
      srv.close(() => resolve(port))
    })
  })
}

async function waitForRpcReady (client: JsonRpcClient, timeoutMs: number = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      await client.blockchain.getBlockCount()
      return
    } catch {
      await new Promise(resolve => setTimeout(resolve, 250))
    }
  }
  throw new Error(`Timed out waiting for defid RPC after ${timeoutMs}ms`)
}

function serializeTx (tx: TransactionSegWit): string {
  const buffer = new SmartBuffer()
  new CTransactionSegWit(tx).toBuffer(buffer)
  return buffer.toBuffer().toString('hex')
}

interface ScanTxOutSetResult {
  unspents: Array<{
    txid: string
    vout: number
    scriptPubKey: string
    amount: number
  }>
}

function createRegtestWhaleAdapter (rpcClient: JsonRpcClient): WhaleApiClient {
  return {
    rpc: {
      getSigningInfo: async () => await rpcClient.blockchain.getSigningInfo()
    },
    fee: {
      estimate: async () => 0.0001
    },
    address: {
      listTransactionUnspent: async (address: string) => {
        const spentInMempool = new Set<string>()
        const mempoolTxIds = await rpcClient.blockchain.getRawMempool(false)
        for (const txid of mempoolTxIds) {
          const tx = await rpcClient.rawtx.getRawTransaction(txid, true)
          for (const vin of tx.vin) {
            if (vin.txid !== undefined && vin.vout !== undefined) {
              spentInMempool.add(`${vin.txid}:${vin.vout}`)
            }
          }
        }
        const scan = await rpcClient.call<ScanTxOutSetResult>(
          'scantxoutset',
          ['start', [`addr(${address})`]],
          'number'
        )
        return scan.unspents
          .filter(u => !spentInMempool.has(`${u.txid}:${u.vout}`))
          .map(u => ({
            vout: {
              txid: u.txid,
              n: u.vout,
              value: u.amount.toFixed(8),
              tokenId: 0
            },
            script: {
              hex: u.scriptPubKey
            }
          }))
      }
    }
  } as unknown as WhaleApiClient
}

describeIfDefid('DF25 regtest integration (getSigningInfo + WhaleWalletAccount)', () => {
  let defidProc: ChildProcess | undefined
  let dataDir: string | undefined
  let rpcClient: JsonRpcClient
  let minerAddress: string
  let account: WhaleWalletAccount
  let account2: WhaleWalletAccount
  let accountScript: { stack: any[] }
  let account2Script: { stack: any[] }
  let accountAddress: string

  async function mineBlocks (count: number): Promise<void> {
    await rpcClient.call('generatetoaddress', [count, minerAddress], 'number')
  }

  async function broadcastAndMine (tx: TransactionSegWit): Promise<{ txid: string, blockHeight: number }> {
    const hex = serializeTx(tx)
    const txid = await rpcClient.rawtx.sendRawTransaction(hex)
    await mineBlocks(1)
    const blockHash = await rpcClient.blockchain.getBestBlockHash()
    const block = await rpcClient.blockchain.getBlock(blockHash, 1)
    expect(block.tx).toContain(txid)
    return { txid, blockHeight: block.height }
  }

  beforeAll(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jellyfish-df25-regtest-'))
    const rpcPort = await getFreePort()
    const p2pPort = await getFreePort()

    defidProc = spawn(DEFID_BIN as string, [
      '-regtest',
      `-datadir=${dataDir}`,
      `-rpcport=${rpcPort}`,
      `-port=${p2pPort}`,
      '-rpcuser=df25test',
      '-rpcpassword=df25pass',
      '-server=1',
      '-txindex=1',
      '-fallbackfee=0.0001',
      '-listen=0',
      '-dummypos=1',
      '-amkheight=1',
      `-masternode_operator=${GENESIS_MN_OPERATOR}`,
      '-printtoconsole=0',
      `-df25height=${DF25_HEIGHT}`
    ], { stdio: 'ignore' })

    rpcClient = new JsonRpcClient(`http://df25test:df25pass@127.0.0.1:${rpcPort}`, {
      headers: { Connection: 'close' }
    })
    await waitForRpcReady(rpcClient)

    await rpcClient.wallet.importPrivKey(GENESIS_MN_OPERATOR_WIF, '', false)
    minerAddress = await rpcClient.wallet.getNewAddress()
    await mineBlocks(105)

    const ellipticPair = WIF.asEllipticPair(TEST_WIF)
    const walletClassic = new WalletClassic(ellipticPair)
    const whaleClient = createRegtestWhaleAdapter(rpcClient)
    account = new WhaleWalletAccount(whaleClient, walletClassic, RegTest)
    accountAddress = await account.getAddress()
    const pubKeyHash = HASH160(await ellipticPair.publicKey())
    accountScript = {
      stack: [OP_CODES.OP_0, OP_CODES.OP_PUSHDATA(pubKeyHash, 'little')]
    }

    const ellipticPair2 = Elliptic.fromPrivKey(Buffer.alloc(32, 2))
    const walletClassic2 = new WalletClassic(ellipticPair2)
    account2 = new WhaleWalletAccount(whaleClient, walletClassic2, RegTest)
    const account2Address = await account2.getAddress()
    const pubKeyHash2 = HASH160(await ellipticPair2.publicKey())
    account2Script = {
      stack: [OP_CODES.OP_0, OP_CODES.OP_PUSHDATA(pubKeyHash2, 'little')]
    }

    // Fund both accounts
    await rpcClient.wallet.sendToAddress(accountAddress, 50)
    await rpcClient.wallet.sendToAddress(account2Address, 50)
    await mineBlocks(1)
  })

  afterAll(async () => {
    try {
      if (rpcClient !== undefined) {
        await rpcClient.call('stop', [], 'number').catch(() => undefined)
      }
    } finally {
      if (defidProc !== undefined && defidProc.exitCode === null) {
        await new Promise<void>(resolve => {
          const timer = setTimeout(() => {
            defidProc?.kill('SIGKILL')
            resolve()
          }, 5_000)
          timer.unref()
          defidProc?.once('exit', () => {
            clearTimeout(timer)
            resolve()
          })
        })
      }
      if (dataDir !== undefined) {
        fs.rmSync(dataDir, { recursive: true, force: true })
      }
    }
  })

  it('should sign and mine UTXO and DfTx transactions before DF25Height', async () => {
    const info = await rpcClient.blockchain.getSigningInfo()
    expect(info.blocks).toBeLessThan(DF25_HEIGHT - 1)
    expect(info.df25_height).toStrictEqual(DF25_HEIGHT)
    expect(info.forkid_active).toStrictEqual(false)
    expect(info.dvm_sighash.ALL).toStrictEqual('0x01')
    expect(info.dvm_sighash.fork_id).toStrictEqual('0x000000')

    const builder = account.withTransactionBuilder()

    // UTXO send
    const utxoTx = await builder.utxo.send(new BigNumber('1'), accountScript, accountScript)
    expect(utxoTx.witness[0].scripts[0].hex.endsWith('01')).toStrictEqual(true)
    const utxoRes = await broadcastAndMine(utxoTx)
    expect(utxoRes.blockHeight).toBeLessThan(DF25_HEIGHT)

    // DfTx (utxosToAccount)
    const dftx = await builder.account.utxosToAccount({
      to: [{ script: accountScript, balances: [{ token: 0, amount: new BigNumber('1') }] }]
    }, accountScript)
    expect(dftx.witness[0].scripts[0].hex.endsWith('01')).toStrictEqual(true)
    const dftxRes = await broadcastAndMine(dftx)
    expect(dftxRes.blockHeight).toBeLessThan(DF25_HEIGHT)
  })

  it('should switch automatically at tip == DF25Height - 1 and mine UTXO + DfTx at DF25Height', async () => {
    // Advance to DF25_HEIGHT - 2 and warm the provider cache inside the boundary window
    let height = await rpcClient.blockchain.getBlockCount()
    if (height < DF25_HEIGHT - 2) {
      await mineBlocks((DF25_HEIGHT - 2) - height)
    }
    account.signingInfoProvider.clearCache()
    const preBoundaryOpt = await account.signingInfoProvider.getSigningOption()
    expect(preBoundaryOpt.sigHashType).toStrictEqual(0x01)
    expect(preBoundaryOpt.forkId).toStrictEqual(0)

    // Advance 1 block to tip == DF25_HEIGHT - 1 (next_block_height == DF25_HEIGHT)
    await mineBlocks(1)
    height = await rpcClient.blockchain.getBlockCount()
    expect(height).toStrictEqual(DF25_HEIGHT - 1)

    const info = await rpcClient.blockchain.getSigningInfo()
    expect(info.blocks).toStrictEqual(DF25_HEIGHT - 1)
    expect(info.next_block_height).toStrictEqual(DF25_HEIGHT)
    expect(info.forkid_active).toStrictEqual(true)
    expect(info.dvm_sighash.ALL).toStrictEqual('0x41')
    expect(info.dvm_sighash.fork_id).not.toStrictEqual('0x000000')

    // Build and broadcast both UTXO (account) and DfTx (account2) at tip == DF25Height - 1
    // without manually clearing cache, so both land in activation block DF25Height
    const builder = account.withTransactionBuilder()
    const utxoTx = await builder.utxo.send(new BigNumber('1'), accountScript, accountScript)
    expect(utxoTx.witness[0].scripts[0].hex.endsWith('41')).toStrictEqual(true)
    const utxoTxId = await rpcClient.rawtx.sendRawTransaction(serializeTx(utxoTx))

    const builder2 = account2.withTransactionBuilder()
    const dftx = await builder2.account.utxosToAccount({
      to: [{ script: account2Script, balances: [{ token: 0, amount: new BigNumber('1') }] }]
    }, account2Script)
    expect(dftx.witness[0].scripts[0].hex.endsWith('41')).toStrictEqual(true)
    const dftxId = await rpcClient.rawtx.sendRawTransaction(serializeTx(dftx))

    await mineBlocks(1)
    const activationBlockHash = await rpcClient.blockchain.getBestBlockHash()
    const activationBlock = await rpcClient.blockchain.getBlock(activationBlockHash, 1)
    expect(activationBlock.height).toStrictEqual(DF25_HEIGHT)
    expect(activationBlock.tx).toContain(utxoTxId)
    expect(activationBlock.tx).toContain(dftxId)
  })

  it('should sign and mine UTXO + DfTx after DF25Height and reject legacy SIGHASH.ALL', async () => {
    const height = await rpcClient.blockchain.getBlockCount()
    expect(height).toBeGreaterThanOrEqual(DF25_HEIGHT)

    const builder = account.withTransactionBuilder()

    // Post-DF25 UTXO send
    const utxoTx = await builder.utxo.send(new BigNumber('1'), accountScript, accountScript)
    expect(utxoTx.witness[0].scripts[0].hex.endsWith('41')).toStrictEqual(true)
    const utxoRes = await broadcastAndMine(utxoTx)
    expect(utxoRes.blockHeight).toBeGreaterThan(DF25_HEIGHT)

    // Post-DF25 DfTx
    const dftx = await builder.account.utxosToAccount({
      to: [{ script: accountScript, balances: [{ token: 0, amount: new BigNumber('1') }] }]
    }, accountScript)
    expect(dftx.witness[0].scripts[0].hex.endsWith('41')).toStrictEqual(true)
    const dftxRes = await broadcastAndMine(dftx)
    expect(dftxRes.blockHeight).toBeGreaterThan(DF25_HEIGHT)

    // Verify rawtx.signRawTransactionWithKey with omitted sigHashType and explicit ALL_FORKID
    const unspents = await account.client.address.listTransactionUnspent(accountAddress, 50)
    const u = unspents[0]
    const unsignedHex = await rpcClient.rawtx.createRawTransaction(
      [{ txid: u.vout.txid, vout: u.vout.n }],
      { [accountAddress]: new BigNumber(u.vout.value).minus('0.001') }
    )
    const prevTxs = [{
      txid: u.vout.txid,
      vout: u.vout.n,
      scriptPubKey: u.script.hex,
      amount: new BigNumber(u.vout.value)
    }]
    const signedDefault = await rpcClient.rawtx.signRawTransactionWithKey(unsignedHex, [TEST_WIF], { prevTxs })
    expect(signedDefault.complete).toStrictEqual(true)
    const acceptDefault = await rpcClient.rawtx.testMempoolAccept(signedDefault.hex)
    expect(acceptDefault.allowed).toStrictEqual(true)

    const signedExplicit = await rpcClient.rawtx.signRawTransactionWithKey(unsignedHex, [TEST_WIF], {
      prevTxs,
      sigHashType: rawtx.SigHashType.ALL_FORKID
    })
    expect(signedExplicit.complete).toStrictEqual(true)
    const acceptExplicit = await rpcClient.rawtx.testMempoolAccept(signedExplicit.hex)
    expect(acceptExplicit.allowed).toStrictEqual(true)

    // Legacy builder (no SigningInfoProvider -> defaults to SIGHASH.ALL 0x01) must be rejected post-DF25
    const legacyBuilder = new P2WPKHTransactionBuilder(
      new WhaleFeeRateProvider(account.client),
      new WhalePrevoutProvider(account, 200),
      { get: (_) => account },
      RegTest
    )
    const legacyTx = await legacyBuilder.utxo.send(new BigNumber('1'), accountScript, accountScript)
    expect(legacyTx.witness[0].scripts[0].hex.endsWith('01')).toStrictEqual(true)
    const acceptLegacy = await rpcClient.rawtx.testMempoolAccept(serializeTx(legacyTx))
    expect(acceptLegacy.allowed).toStrictEqual(false)
  })
})
