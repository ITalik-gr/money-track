// §CASH-BAL: which hand-written row an operation page may correct or delete.
import type { TxDetail } from "../../shared/api/transactions.ts";

const isHand = (source: string | null | undefined) => source === "cash" || source === "manual" || source === "shortcut";

export interface HandSide {
  id: string; amount: number; currency: number;
  /** The other leg of the same transfer, as seen from this one. */
  other: { amount: number; currency: number; hand: boolean } | null;
}

/**
 * The row itself when a person typed it; otherwise the hand-written other leg of its transfer.
 * The feed hides a pair's incoming leg, so «card → cash» is reachable only through the bank's row.
 */
export function handSide(tx: TxDetail): HandSide | null {
  const self = { amount: tx.amount, currency: tx.currency_code, hand: isHand(tx.source) };
  const pair = tx.pair_tx_id
    ? { amount: tx.pair_amount!, currency: tx.pair_currency!, hand: isHand(tx.pair_source) }
    : null;
  if (self.hand) return { id: tx.id, amount: self.amount, currency: self.currency, other: pair };
  if (pair?.hand) return { id: tx.pair_tx_id!, amount: pair.amount, currency: pair.currency, other: self };
  return null;
}

/** A same-currency transfer with a bank leg has one amount, and it is the bank's. */
export function amountEditable(side: HandSide): boolean {
  return !side.other || side.other.hand || side.other.currency !== side.currency;
}
