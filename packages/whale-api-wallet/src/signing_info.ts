import { SIGHASH } from '@defichain/jellyfish-transaction'
import { SignOption } from '@defichain/jellyfish-transaction-signature'
import { SigningInfoProvider } from '@defichain/jellyfish-transaction-builder'
import { rpc, WhaleApiClient, WhaleApiErrorType, WhaleApiException } from '@defichain/whale-api-client'

const DEFAULT_CACHE_TTL_MS = 15_000
const DEFAULT_BOUNDARY_WINDOW_BLOCKS = 5
const LEGACY_SIGN_OPTION: SignOption = {
  sigHashType: SIGHASH.ALL,
  forkId: 0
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
 * unupgraded Ocean/defid backend returning 404, 403 (method not whitelisted), or RPC -32601.
 */
export class WhaleSigningInfoProvider implements SigningInfoProvider {
  private readonly cacheTtlMs: number
  private readonly boundaryWindowBlocks: number
  private readonly now: () => number
  private cached?: CachedSigningOption

  constructor (
    protected readonly client: WhaleApiClient,
    options: WhaleSigningInfoProviderOptions = {}
  ) {
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS
    this.boundaryWindowBlocks = options.boundaryWindowBlocks ?? DEFAULT_BOUNDARY_WINDOW_BLOCKS
    this.now = options.now ?? (() => Date.now())
  }

  /**
   * Clear any cached signing option so the next getSigningOption() call fetches fresh parameters.
   */
  clearCache (): void {
    this.cached = undefined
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
      const nearBoundary = Math.abs(info.next_block_height - info.df25_height) <= this.boundaryWindowBlocks

      this.cached = {
        option,
        fetchedAt: this.now(),
        nearBoundary
      }
      return { ...option }
    } catch (err) {
      if (isLegacyUnsupportedError(err)) {
        this.cached = {
          option: { ...LEGACY_SIGN_OPTION },
          fetchedAt: this.now(),
          nearBoundary: false
        }
        return { ...LEGACY_SIGN_OPTION }
      }
      throw err
    }
  }
}
