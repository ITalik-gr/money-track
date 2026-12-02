/**
 * §CASH-BAL — a hand-entered operation moves the balance of the MANUAL account it lands on.
 *
 * Before 2026-12-02 a cash entry wrote only the transaction row. Salary handed over in cash was
 * then income in Statistics, in the month's savings rate and in the AI's numbers, while the cash
 * account still said 0 — so the cushion, own funds, runway and the health score never saw the
 * money. One operation, two answers. A cash account has no bank to state its balance: the entries
 * ARE its balance, so the entry must move it.
 *
 * Bank accounts are untouched (the bank states their balance), and CSV imports do not move a
 * balance either (see `HAND_SOURCES`). A typed balance stays the user's correction: setting it on
 * the Accounts page overrides whatever the entries summed to.
 */
import type { AppDb } from "../platform/db-shim.ts";
import { currencyCode } from "../../../shared/currency.ts";
import { getState } from "./repo.ts";
import { recordBalance } from "../../repo/accounts.ts";
import * as manual from "../../repo/manual-tx.ts";

/**
 * Find or create the active cash account in this currency.
 *
 * The title is written ONCE, at creation, in the locale the owner had then — it is stored user
 * data from that point on (B3). A second cash account (another currency) carries its code, so the
 * two can be told apart in every list.
 */
export async function ensureCashAccount(db: AppDb, currency = 980): Promise<string> {
  const existing = await manual.findCashAccount(db, currency);
  if (existing) return existing;
  const base = (await getState(db, "locale")) === "en" ? "Cash" : "Готівка";
  const title = (await manual.hasAnyCashAccount(db)) ? `${base} ${currencyCode(currency)}` : base;
  const id = crypto.randomUUID();
  await manual.createCashAccount(db, id, title, currency, Math.floor(Date.now() / 1000));
  return id;
}

export interface NewTxInput {
  account_id?: string;
  amount: number;            // minor units, sign included (витрата = від'ємна)
  currency_code?: number;
  time?: number;
  merchant?: string | null;
  category_id?: number | null;
  user_note?: string | null;
  source?: string;           // 'cash' | 'manual' | 'shortcut'
  receipt_id?: number | null;
}

/**
 * Create a hand-entered transaction. Without an account, `cash` routes to the cash account of the
 * entry's currency. With one, the ACCOUNT's currency wins: `transactions.currency_code` is the
 * account's currency by the canon, and a manual balance is a sum in exactly that unit.
 */
export async function createCashTx(db: AppDb, b: NewTxInput): Promise<string> {
  const source = b.source ?? "cash";
  if (!manual.isHandSource(source)) throw new Error("source must be cash, manual or shortcut");
  const amount = Math.round(Number(b.amount));
  if (!Number.isFinite(amount) || amount === 0) throw new Error("amount must be a non-zero integer");

  let accountId: string;
  let currency: number;
  let isManual: boolean;
  if (b.account_id) {
    const acc = await manual.accountBrief(db, b.account_id);
    if (!acc) throw new Error("account not found");
    accountId = acc.id;
    currency = acc.currency_code ?? b.currency_code ?? 980;
    isManual = !!acc.is_manual;
  } else if (source === "cash") {
    currency = b.currency_code ?? 980;
    accountId = await ensureCashAccount(db, currency);
    isManual = true;
  } else {
    throw new Error("account_id required");
  }

  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  await manual.insertHandRow(db, {
    id, account_id: accountId, source, time: b.time ?? now, amount, currency_code: currency,
    category_id: b.category_id ?? null, merchant: b.merchant ?? null, user_note: b.user_note ?? null,
    receipt_id: b.receipt_id ?? null,
  }, now);
  if (isManual) await snapshot(db, [accountId], now);
  return id;
}

/**
 * Balance moves for rows written by another writer (the shortcut goes through
 * `upsertCanonicalTx`, the manual transfer through `insertTransferPair`). Bank accounts are
 * skipped by the statement itself.
 */
export async function moveManualBalances(db: AppDb, moves: { account_id: string; delta: number }[]): Promise<void> {
  if (!moves.length) return;
  const now = Math.floor(Date.now() / 1000);
  await db.batch(moves.map((m) => manual.shiftStmt(db, m.account_id, m.delta, now)));
  await snapshot(db, moves.map((m) => m.account_id), now);
}

export type DeleteOutcome = "ok" | "not_found" | "not_hand_entered" | "has_reimbursement";

/**
 * Delete a hand-entered operation, taking its amount back out of the manual balance. The other leg
 * of a transfer goes with it when it was hand-written too; a bank leg (§XFER-ADOPT) stays,
 * unpaired — the next statement would restate it anyway. A row inside a compensation is refused:
 * unlinking first keeps `reimbursed` honest.
 */
export async function deleteHandTx(db: AppDb, id: string): Promise<DeleteOutcome> {
  const legs = await manual.legsOf(db, id);
  const target = legs.find((l) => l.id === id);
  if (!target) return "not_found";
  if (!manual.isHandSource(target.source)) return "not_hand_entered";
  const own = legs.filter((l) => manual.isHandSource(l.source));
  if (await manual.hasReimbursementLinks(db, own.map((l) => l.id))) return "has_reimbursement";
  const now = Math.floor(Date.now() / 1000);
  await manual.deleteHandRows(db, own, now);
  await snapshot(db, own.map((l) => l.account_id), now);
  return "ok";
}

export type AmountOutcome =
  "ok" | "not_found" | "not_hand_entered" | "bad_amount" | "bank_pair" | "has_reimbursement" | "has_split";

/**
 * Correct the amount of a hand-entered operation, moving the manual balance by the difference.
 * Amounts are POSITIVE minor units: the direction of a row is not what is being corrected. In a
 * same-currency transfer both legs are one number, so both change — and if the other one is the
 * bank's, neither can. Across currencies each leg has its own, `pairAmount` for the other.
 */
export async function setHandAmount(
  db: AppDb, id: string, amount: number, pairAmount?: number,
): Promise<AmountOutcome> {
  const legs = await manual.legsOf(db, id);
  const target = legs.find((l) => l.id === id);
  if (!target) return "not_found";
  if (!manual.isHandSource(target.source)) return "not_hand_entered";
  const valid = (n: number) => Number.isInteger(n) && n > 0;
  if (!valid(amount) || (pairAmount !== undefined && !valid(pairAmount))) return "bad_amount";

  const next = new Map([[id, Math.sign(target.amount) * amount]]);
  const other = legs.find((l) => l.id !== id);
  if (other) {
    const currency = new Map<string, number | null>();
    for (const l of [target, other]) currency.set(l.id, (await manual.accountBrief(db, l.account_id))?.currency_code ?? null);
    const same = currency.get(target.id) === currency.get(other.id);
    const wanted = same ? amount : pairAmount;
    if (wanted !== undefined && wanted !== Math.abs(other.amount)) {
      if (!manual.isHandSource(other.source)) return "bank_pair";
      next.set(other.id, Math.sign(other.amount) * wanted);
    }
  }

  const changes = legs
    .filter((l) => next.has(l.id) && next.get(l.id) !== l.amount)
    .map((l) => ({ id: l.id, account_id: l.account_id, amount: next.get(l.id)!, delta: next.get(l.id)! - l.amount }));
  if (!changes.length) return "ok";
  const ids = changes.map((c) => c.id);
  if (await manual.hasReimbursementLinks(db, ids)) return "has_reimbursement";
  if (await manual.hasSplitRows(db, ids)) return "has_split";
  const now = Math.floor(Date.now() / 1000);
  await manual.setHandAmounts(db, changes, now);
  await snapshot(db, changes.map((c) => c.account_id), now);
  return "ok";
}

/** Net-worth history point for every manual account just moved (a level, one per day). */
async function snapshot(db: AppDb, ids: string[], now: number): Promise<void> {
  for (const a of await manual.manualBalances(db, [...new Set(ids)])) {
    await recordBalance(db, a.id, a.balance, now);
  }
}
