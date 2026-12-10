// Thrown when a buyer tries to switch an order away from crypto or bank
// transfer: money may already be on its way through that method.
export class PaymentMethodLockedError extends Error {
  constructor(public readonly lockedTo: 'coinbase' | 'bank_transfer') {
    super(
      lockedTo === 'coinbase'
        ? 'This order is waiting for your crypto payment. To pay another way, go back and place the order again.'
        : 'This order is waiting for your bank transfer. To pay another way, go back and place the order again.'
    )
    this.name = 'PaymentMethodLockedError'
  }
}

// Thrown when the order's payment changed between reading it and switching it,
// for example a stale tab started a new card payment. Trying again is safe.
export class PaymentChangedError extends Error {
  constructor() {
    super('The payment for this order just changed. Please try again.')
    this.name = 'PaymentChangedError'
  }
}
