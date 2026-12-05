import { Transaction, TransactionSegWit, Vout } from '@defichain/jellyfish-transaction'
import { SignOption } from '@defichain/jellyfish-transaction-signature'
import { EllipticPair } from '@defichain/jellyfish-crypto'

/**
 * WalletEllipticPair extends EllipticPair with additional interface to sign transaction.
 *
 * WalletEllipticPair uses a managed wallet design where defaults are decided by the implementation.
 * Keeping the WalletEllipticPair to conventional defaults and options to none.
 */
export interface WalletEllipticPair extends EllipticPair {

  /**
   * WalletEllipticPair transaction signing.
   *
   * @param {Transaction} transaction to sign
   * @param {Vout[]} prevouts of the transaction to fund this transaction
   * @param {SignOption} [option] optional signing options (defaults to SIGHASH.ALL when omitted)
   * @return {TransactionSegWit} a signed transaction
   */
  signTx: (transaction: Transaction, prevouts: Vout[], option?: SignOption) => Promise<TransactionSegWit>

}
