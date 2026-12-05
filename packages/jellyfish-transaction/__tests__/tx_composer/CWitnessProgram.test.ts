import BigNumber from 'bignumber.js'
import { SmartBuffer } from 'smart-buffer'
import { CWitnessProgram, OP_CODES, SIGHASH, WitnessProgram } from '../../src'

describe('SIGHASH FORKID enum and CWitnessProgram', () => {
  it('should define FORKID and all 6 FORKID sighash combinations', () => {
    expect(SIGHASH.FORKID).toStrictEqual(0x40)
    expect(SIGHASH.ALL_FORKID).toStrictEqual(0x41)
    expect(SIGHASH.NONE_FORKID).toStrictEqual(0x42)
    expect(SIGHASH.SINGLE_FORKID).toStrictEqual(0x43)
    expect(SIGHASH.ALL_FORKID_ANYONECANPAY).toStrictEqual(0xc1)
    expect(SIGHASH.NONE_FORKID_ANYONECANPAY).toStrictEqual(0xc2)
    expect(SIGHASH.SINGLE_FORKID_ANYONECANPAY).toStrictEqual(0xc3)
  })

  const baseProgram: Omit<WitnessProgram, 'hashType'> = {
    version: 0x00000004,
    hashPrevouts: '11'.repeat(32),
    hashSequence: '22'.repeat(32),
    outpointTxId: '33'.repeat(32),
    outpointIndex: 1,
    scriptCode: {
      stack: [
        OP_CODES.OP_DUP,
        OP_CODES.OP_HASH160,
        OP_CODES.OP_PUSHDATA(Buffer.from('1d0f172a0ecb48aee1be1f2687d2963ae33f71a1', 'hex'), 'little'),
        OP_CODES.OP_EQUALVERIFY,
        OP_CODES.OP_CHECKSIG
      ]
    },
    value: new BigNumber('6'),
    sequence: 0xffffffff,
    hashOutputs: '44'.repeat(32),
    lockTime: 0x00000011
  }

  it.each([
    { label: 'legacy SIGHASH.ALL (forkId = 0)', hashType: SIGHASH.ALL, expectedTailHex: '01000000' },
    { label: 'DF25_FORK_ID (0x004446) with ALL_FORKID', hashType: (SIGHASH.ALL_FORKID | (0x004446 << 8)) >>> 0, expectedTailHex: '41464400' },
    { label: 'DF25_FORK_ID (0x004446) with SINGLE_FORKID_ANYONECANPAY', hashType: (SIGHASH.SINGLE_FORKID_ANYONECANPAY | (0x004446 << 8)) >>> 0, expectedTailHex: 'c3464400' },
    { label: 'max 24-bit forkId (0xffffff) with ALL_FORKID', hashType: (SIGHASH.ALL_FORKID | (0xffffff << 8)) >>> 0, expectedTailHex: '41ffffff' }
  ])('should serialize and deserialize 32-bit hashType in little-endian for $label', ({ hashType, expectedTailHex }) => {
    const program: WitnessProgram = {
      ...baseProgram,
      hashType
    }

    const encoded = new CWitnessProgram(program).asBuffer()
    expect(encoded.subarray(encoded.length - 4).toString('hex')).toStrictEqual(expectedTailHex)

    const decoded = new CWitnessProgram(SmartBuffer.fromBuffer(encoded)).toObject()
    expect(decoded.hashType).toStrictEqual(hashType)
  })
})
