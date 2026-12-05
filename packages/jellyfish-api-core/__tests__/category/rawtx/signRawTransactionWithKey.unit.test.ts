import { ApiClient, Precision, PrecisionPath, rawtx } from '../../../src'

class MockApiClient extends ApiClient {
  public lastCall?: { method: string, params: unknown[], precision: Precision | PrecisionPath }
  public nextResponse: unknown = { hex: '00', complete: true, errors: [] }

  async call<T> (method: string, params: unknown[], precision: Precision | PrecisionPath): Promise<T> {
    this.lastCall = { method, params, precision }
    return this.nextResponse as T
  }
}

describe('rawtx SigHashType FORKID and signRawTransactionWithKey', () => {
  it('should expose all 6 FORKID SigHashType enum strings', () => {
    expect(rawtx.SigHashType.ALL_FORKID).toStrictEqual('ALL|FORKID')
    expect(rawtx.SigHashType.NONE_FORKID).toStrictEqual('NONE|FORKID')
    expect(rawtx.SigHashType.SINGLE_FORKID).toStrictEqual('SINGLE|FORKID')
    expect(rawtx.SigHashType.ALL_FORKID_ANYONECANPAY).toStrictEqual('ALL|FORKID|ANYONECANPAY')
    expect(rawtx.SigHashType.NONE_FORKID_ANYONECANPAY).toStrictEqual('NONE|FORKID|ANYONECANPAY')
    expect(rawtx.SigHashType.SINGLE_FORKID_ANYONECANPAY).toStrictEqual('SINGLE|FORKID|ANYONECANPAY')
  })

  it('should omit sigHashType parameter when not provided so defid applies height-aware default', async () => {
    const client = new MockApiClient()

    await client.rawtx.signRawTransactionWithKey('deadbeef', ['cPrivKey'])

    expect(client.lastCall).toStrictEqual({
      method: 'signrawtransactionwithkey',
      params: ['deadbeef', ['cPrivKey'], []],
      precision: 'number'
    })
  })

  it('should forward explicit FORKID sigHashType when provided', async () => {
    const client = new MockApiClient()

    await client.rawtx.signRawTransactionWithKey('deadbeef', ['cPrivKey'], {
      sigHashType: rawtx.SigHashType.ALL_FORKID
    })

    expect(client.lastCall).toStrictEqual({
      method: 'signrawtransactionwithkey',
      params: ['deadbeef', ['cPrivKey'], [], 'ALL|FORKID'],
      precision: 'number'
    })
  })
})
