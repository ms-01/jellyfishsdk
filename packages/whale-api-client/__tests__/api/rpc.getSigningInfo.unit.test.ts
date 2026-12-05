import { Method, ResponseAsString, rpc, WhaleApiClient } from '../../src'

class MockWhaleApiClient extends WhaleApiClient {
  public lastRequest?: { method: Method, path: string, body?: string }
  public nextBody: string = '{}'

  constructor () {
    super({ url: 'http://localhost:3000', network: 'regtest', version: 'v0' })
  }

  async requestAsString (method: Method, path: string, body?: string): Promise<ResponseAsString> {
    this.lastRequest = { method, path, body }
    return {
      status: 200,
      body: this.nextBody
    }
  }
}

describe('whale-api-client rpc.getSigningInfo', () => {
  it('should POST rpc/getsigninginfo and return parsed SigningInfo', async () => {
    const client = new MockWhaleApiClient()
    const expected: rpc.SigningInfo = {
      blocks: 200,
      next_block_height: 201,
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
    client.nextBody = JSON.stringify({ data: expected })

    const info = await client.rpc.getSigningInfo()

    expect(client.lastRequest).toStrictEqual({
      method: 'POST',
      path: 'rpc/getsigninginfo',
      body: JSON.stringify({ params: [] })
    })
    expect(info).toStrictEqual(expected)
  })
})
