import { NetworkName } from '@defichain/jellyfish-network'
import { SIGHASH } from '@defichain/jellyfish-transaction'
import { SignOption } from '@defichain/jellyfish-transaction-signature'
import { SigningInfoProvider } from '@defichain/jellyfish-transaction-builder'
import { rpc, WhaleApiClient, WhaleApiErrorType, WhaleApiException } from '@defichain/whale-api-client'

const DEFAULT_CACHE_TTL_MS = 15_000
const DEFAULT_BOUNDARY_WINDOW_BLOCKS = 5
const INT32_MAX = 0x7fffffff
const LEGACY_SIGN_OPTION: SignOption = {
  sigHashType: SIGHASH.ALL,
  forkId: 0
}

/**
 * Known DF25 activation heights per network (matching chainparams.cpp).
 * Networks without a scheduled activation height (or dynamic regtest heights) are omitted.
 */
export const DEFAULT_DF25_HEIGHT_BY_NETWORK: Readonly<Partial<Record<NetworkName, number>>> = {
  mainnet: 6564035
}

export interface WhaleSigningInfoProviderOptions {
  /**
   * Cache TTL in milliseconds when not near the DF25 activation boundary.
   * @default 15000
   */
  cacheTtlMs?: number

  /**
   * Number of blocks before/after df25_height within which the cache is bypassed
   * so activation and reorgs across DF25Height - 1 take effect immediately.
   * @default 5
   */
  boundaryWindowBlocks?: number

  /**
   * Clock source in milliseconds since epoch (primarily for deterministic testing).
   * @default Date.now
   */
  now?: () => number

  /**
   * Target network used to resolve the default DF25 activation height when
   * getsigninginfo is unavailable.
   * @default 'mainnet'
   */
  network?: NetworkName

  /**
   * Explicit DF25 activation height override (positive integer).
   * Takes precedence over server-reported df25_height and network defaults.
   */
  df25Height?: number
}

interface CachedSigningOption {
  option: SignOption
  fetchedAt: number
  nearBoundary: boolean
}

function parseHexUint (value: unknown, field: string, maxHexDigits: number, maxValue: number): number {
  if (typeof value !== 'string') {
    throw new Error(`Invalid signing info ${field}: expected hex string`)
  }
  const hexPattern = new RegExp(`^0x[0-9a-fA-F]{1,${maxHexDigits}}$`)
  if (!hexPattern.test(value)) {
    throw new Error(`Invalid signing info ${field}: malformed hex '${value}'`)
  }
  const parsed = Number.parseInt(value.slice(2), 16)
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > maxValue) {
    throw new Error(`Invalid signing info ${field}: out of range '${value}'`)
  }
  return parsed
}

function parseSigningInfo (info: rpc.SigningInfo): SignOption {
  if (info === null || info === undefined || typeof info !== 'object') {
    throw new Error('Invalid signing info response: expected object')
  }
  if (typeof info.next_block_height !== 'number' || !Number.isInteger(info.next_block_height)) {
    throw new Error('Invalid signing info response: missing integer next_block_height')
  }
  if (typeof info.df25_height !== 'number' || !Number.isInteger(info.df25_height)) {
    throw new Error('Invalid signing info response: missing integer df25_height')
  }
  if (info.dvm_sighash === null || info.dvm_sighash === undefined || typeof info.dvm_sighash !== 'object') {
    throw new Error('Invalid signing info response: missing dvm_sighash table')
  }

  const sigHashType = parseHexUint(info.dvm_sighash.ALL, 'dvm_sighash.ALL', 2, 0xff)
  const forkId = parseHexUint(info.dvm_sighash.fork_id, 'dvm_sighash.fork_id', 6, 0xffffff)

  if (forkId !== 0 && (sigHashType & SIGHASH.FORKID) === 0) {
    throw new Error(
      `Invalid signing info: non-zero fork_id (${info.dvm_sighash.fork_id}) requires SIGHASH_FORKID bit in dvm_sighash.ALL (${info.dvm_sighash.ALL})`
    )
  }

  return {
    sigHashType: sigHashType as SIGHASH,
    forkId
  }
}

function isLegacyUnsupportedError (err: unknown): boolean {
  if (err instanceof WhaleApiException) {
    if (err.code === 404 || err.type === WhaleApiErrorType.NotFound) {
      return true
    }
    const message = (err.error.message ?? '').toLowerCase()
    if ((err.code === 403 || err.type === WhaleApiErrorType.Forbidden) && message.includes('not whitelisted')) {
      return true
    }
    if (message.includes('-32601') || message.includes('method not found')) {
      return true
    }
    return false
  }

  if (err !== null && typeof err === 'object') {
    const payload = (err as { payload?: { code?: unknown, message?: unknown } }).payload
    if (payload?.code === -32601) {
      return true
    }
  }

  return false
}

/**
 * Boundary-aware caching SigningInfoProvider backed by WhaleApiClient.rpc.getSigningInfo().
 *
 * Falls back safely to legacy SIGHASH.ALL (0x01, forkId = 0) only when talking to an
 * unupgraded Ocean/defid backend returning 404, 403 (method not whitelisted), or RPC -32601
 * AND the chain is confirmed to be below DF25Height (or no DF25Height is known for the network).
 * At or above DF25Height (or if chain height cannot be verified), fails closed with a clear error.
 */
export class WhaleSigningInfoProvider implements SigningInfoProvider {
  private readonly cacheTtlMs: number
  private readonly boundaryWindowBlocks: number
  private readonly now: () => number
  private readonly network: NetworkName
  private readonly configuredDf25Height?: number
  private lastKnownDf25Height?: number
  private cached?: CachedSigningOption

  constructor (
    protected readonly client: WhaleApiClient,
    options: WhaleSigningInfoProviderOptions = {}
  ) {
    if (options.df25Height !== undefined) {
      if (
        typeof options.df25Height !== 'number' ||
        !Number.isFinite(options.df25Height) ||
        !Number.isInteger(options.df25Height) ||
        options.df25Height <= 0
      ) {
        throw new Error(`Invalid df25Height: expected positive integer, received ${String(options.df25Height)}`)
      }
    }

    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS
    this.boundaryWindowBlocks = options.boundaryWindowBlocks ?? DEFAULT_BOUNDARY_WINDOW_BLOCKS
    this.now = options.now ?? (() => Date.now())
    this.network = options.network ?? 'mainnet'
    this.configuredDf25Height = options.df25Height
  }

  /**
   * Clear any cached signing option so the next getSigningOption() call fetches fresh parameters.
   */
  clearCache (): void {
    this.cached = undefined
  }

  private resolveDf25Height (): number | undefined {
    return this.configuredDf25Height ?? this.lastKnownDf25Height ?? DEFAULT_DF25_HEIGHT_BY_NETWORK[this.network]
  }

  private async handleLegacyUnsupported (): Promise<SignOption> {
    const df25Height = this.resolveDf25Height()
    if (df25Height === undefined) {
      this.cached = {
        option: { ...LEGACY_SIGN_OPTION },
        fetchedAt: this.now(),
        nearBoundary: false
      }
      return { ...LEGACY_SIGN_OPTION }
    }

    if (typeof this.client.stats?.get !== 'function') {
      throw new Error(
        `Refusing to sign transaction: getsigninginfo is unavailable and current block height could not be verified below DF25Height (${df25Height}) because stats API is unavailable.`
      )
    }

    let blocks: unknown
    try {
      const stats = await this.client.stats.get()
      blocks = stats?.count?.blocks
    } catch (statsErr) {
      const reason = statsErr instanceof Error ? statsErr.message : String(statsErr)
      throw new Error(
        `Refusing to sign transaction: getsigninginfo is unavailable and current block height could not be verified below DF25Height (${df25Height}): ${reason}`
      )
    }

    if (typeof blocks !== 'number' || !Number.isInteger(blocks) || blocks < 0) {
      throw new Error(
        `Refusing to sign transaction: getsigninginfo is unavailable and current block height could not be verified below DF25Height (${df25Height}) (invalid stats.count.blocks).`
      )
    }

    const nextBlockHeight = blocks + 1
    if (nextBlockHeight >= df25Height) {
      throw new Error(
        `Refusing to sign transaction: connected backend does not support DF25 getsigninginfo at height ${nextBlockHeight} (DF25Height=${df25Height}). Upgrade the Ocean/defid backend or switch to a DF25-compatible endpoint.`
      )
    }

    const nearBoundary = Math.abs(nextBlockHeight - df25Height) <= this.boundaryWindowBlocks
    this.cached = {
      option: { ...LEGACY_SIGN_OPTION },
      fetchedAt: this.now(),
      nearBoundary
    }
    return { ...LEGACY_SIGN_OPTION }
  }

  async getSigningOption (): Promise<SignOption> {
    const now = this.now()
    if (
      this.cached !== undefined &&
      !this.cached.nearBoundary &&
      (now - this.cached.fetchedAt) < this.cacheTtlMs
    ) {
      return { ...this.cached.option }
    }

    try {
      const info = await this.client.rpc.getSigningInfo()
      const option = parseSigningInfo(info)
      if (info.df25_height > 0 && info.df25_height < INT32_MAX) {
        this.lastKnownDf25Height = info.df25_height
      }
      const nearBoundary = Math.abs(info.next_block_height - info.df25_height) <= this.boundaryWindowBlocks

      this.cached = {
        option,
        fetchedAt: this.now(),
        nearBoundary
      }
      return { ...option }
    } catch (err) {
      if (isLegacyUnsupportedError(err)) {
        return await this.handleLegacyUnsupported()
      }
      throw err
    }
  }
}
