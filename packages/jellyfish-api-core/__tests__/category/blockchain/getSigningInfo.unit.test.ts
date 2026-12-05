import { ApiClient, blockchain, Precision, PrecisionPath } from '../../../src'

class MockApiClient extends ApiClient {
  public lastCall?: { method: string, params: unknown[], precision: Precision | PrecisionPath }
  public nextResponse: unknown

  async call<T> (method: string, params: unknown[], precision: Precision | PrecisionPath): Promise<T> {
    this.lastCall = { method, params, precision }
    return this.nextResponse as T
  }
}

describe('blockchain.getSigningInfo', () => {
  it('should call getsigninginfo RPC and return typed SigningInfo', async () => {
    const client = new MockApiClient()
    const expected: blockchain.SigningInfo = {
      blocks: 199,
      next_block_height: 200,
      df25_height: 200,
      forkid_active: true,
      dvm_sighash: {
        ALL: '0x41',
        NONE: '0x42',
        SINGLE: '0x43',
        ALL_ANYONECANPAY: '0xc1',
        NONE_ANYONECANPAY: '0xc2',
        SINGLE_ANYONECANPAY: '0xc3',
        fork_id: '0x004446'
      }
    }
    client.nextResponse = expected

    const info = await client.blockchain.getSigningInfo()

    expect(client.lastCall).toStrictEqual({
      method: 'getsigninginfo',
      params: [],
      precision: 'number'
    })
    expect(info).toStrictEqual(expected)
  })
})
