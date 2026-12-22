export function formatMinorUnits(amount: bigint | number, currency: string): string {
  if (typeof amount !== 'bigint' && !Number.isSafeInteger(amount)) {
    throw new RangeError('amount must be a bigint or a safe integer');
  }
  // The currency may come from another member, so only the wallet payload form is shown.
  if (!/^[A-Z]{3}$/.test(currency)) throw new RangeError('currency must be three capital letters');
  return `${String(amount)} ${currency} (minor units)`;
}
