// Writes of HAND-ENTERED operations (§CASH-BAL): the cash entry, a manual row on a picked
// account, the phone shortcut, the receipt with no bank match, the manual transfer pair.
//
// Why a file of its own: these are the only writes that must move an account balance together
// with the row. A bank row never does — the bank states its balance (`syncAccounts`, the webhook
// event) — so every balance statement here carries `is_manual = 1` in its WHERE clause, and a
// hand entry on a monobank card leaves the bank's number alone.
import type { AppDb } from "../lib/platform/db-shim.ts";

/** Sources a person typed. `import` (CSV) is NOT one: a statement restates history that a typed
 *  balance already contains, so moving the balance by it would count the money twice. */
export const HAND_SOURCES = ["cash", "manual", "shortcut"] as const;
export type HandSource = (typeof HAND_SOURCES)[number];

export function isHandSource(s: string | null | undefined): s is HandSource {
  return (HAND_SOURCES as readonly string[]).includes(s ?? "");
}

export interface AccountBrief { id: string; currency_code: number | null; is_manual: number; type: string | null }

export async function accountBrief(db: AppDb, id: string): Promise<AccountBrief | null> {
  return await db.prepare("SELECT id, currency_code, is_manual, type FROM accounts WHERE id = ?")
    .bind(id).first<AccountBrief>();
}

/** The active cash account IN THIS CURRENCY — a dollar banknote is not a hryvnia one, and the
 *  canon converts by the account's currency, so mixing them in one balance would be wrong money. */
export async function findCashAccount(db: AppDb, currency: number): Promise<string | null> {
  const r = await db.prepare(
    "SELECT id FROM accounts WHERE type = 'cash' AND is_active = 1 AND currency_code = ? ORDER BY rowid LIMIT 1",
  ).bind(currency).first<{ id: string }>();
  return r?.id ?? null;
}

export async function hasAnyCashAccount(db: AppDb): Promise<boolean> {
  return !!(await db.prepare("SELECT 1 FROM accounts WHERE type = 'cash' AND is_active = 1 LIMIT 1").first());
}

export async function createCashAccount(
  db: AppDb, id: string, title: string, currency: number, now: number,
): Promise<void> {
  // `provider` and `role` are stated, never left to the column defaults: the provider default is
  // 'mono' (migration 0042), which grouped an auto-created cash account under monobank.
  await db.prepare(
    `INSERT INTO accounts (id, type, title, currency_code, balance, credit_limit, role, provider, is_manual, is_active, updated_at)
     VALUES (?, 'cash', ?, ?, 0, 0, 'liquid', 'manual', 1, 1, ?)`,
  ).bind(id, title, currency, now).run();
}

export interface HandRow {
  id: string; account_id: string; source: HandSource; time: number; amount: number;
  currency_code: number; category_id: number | null; merchant: string | null;
  user_note: string | null; receipt_id: number | null;
}

/** The row and the balance move in ONE batch: a row without its balance move is exactly the
 *  «counted in statistics, absent from the cushion» bug this file exists to close. */
export async function insertHandRow(db: AppDb, r: HandRow, now: number): Promise<void> {
  await db.batch([
    db.prepare(
      `INSERT INTO transactions (id, account_id, source, time, amount, currency_code, category_id, merchant, user_note, receipt_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(r.id, r.account_id, r.source, r.time, r.amount, r.currency_code, r.category_id,
      r.merchant, r.user_note, r.receipt_id, now),
    shiftStmt(db, r.account_id, r.amount, now),
  ]);
}

/** Balance move of a MANUAL account; a no-op on a bank account by the WHERE clause. */
export function shiftStmt(db: AppDb, accountId: string, delta: number, now: number) {
  return db.prepare("UPDATE accounts SET balance = COALESCE(balance, 0) + ?, updated_at = ? WHERE id = ? AND is_manual = 1")
    .bind(delta, now, accountId);
}

/** Current balance of the manual accounts given — for the net-worth snapshot after a move. */
export async function manualBalances(db: AppDb, ids: string[]): Promise<{ id: string; balance: number }[]> {
  if (!ids.length) return [];
  const r = await db.prepare(
    `SELECT id, balance FROM accounts WHERE is_manual = 1 AND id IN (${ids.map(() => "?").join(",")})`,
  ).bind(...ids).all<{ id: string; balance: number }>();
  return r.results ?? [];
}

export interface DeletableLeg { id: string; account_id: string; amount: number; source: string; transfer_pair_id: string | null }

/** The row and, for a manual transfer, its other leg — a pair is one movement and goes together. */
export async function legsOf(db: AppDb, id: string): Promise<DeletableLeg[]> {
  const tx = await db.prepare(
    "SELECT id, account_id, amount, source, transfer_pair_id FROM transactions WHERE id = ?",
  ).bind(id).first<DeletableLeg>();
  if (!tx) return [];
  if (!tx.transfer_pair_id) return [tx];
  const r = await db.prepare(
    "SELECT id, account_id, amount, source, transfer_pair_id FROM transactions WHERE transfer_pair_id = ?",
  ).bind(tx.transfer_pair_id).all<DeletableLeg>();
  return r.results ?? [tx];
}

/** Whether any of the rows takes part in a compensation (§COMPENSATION) on either side. */
export async function hasReimbursementLinks(db: AppDb, ids: string[]): Promise<boolean> {
  const marks = ids.map(() => "?").join(",");
  const r = await db.prepare(
    `SELECT EXISTS (SELECT 1 FROM tx_reimbursements WHERE expense_id IN (${marks}) OR source_tx_id IN (${marks}))
         OR EXISTS (SELECT 1 FROM transactions WHERE id IN (${marks}) AND (reimbursed <> 0 OR reimburses_total <> 0)) AS linked`,
  ).bind(...ids, ...ids, ...ids).first<{ linked: number }>();
  return !!r?.linked;
}

/**
 * Removes hand-entered rows and takes their amounts back out of the manual balances, in one batch.
 * Every table that points at a transaction is cleared first, so the delete holds with foreign keys
 * enforced; a receipt keeps its photo and items and only loses the link.
 */
export async function deleteHandRows(db: AppDb, legs: DeletableLeg[], now: number): Promise<void> {
  const stmts = [];
  for (const l of legs) {
    stmts.push(
      db.prepare("DELETE FROM transaction_tags WHERE transaction_id = ?").bind(l.id),
      db.prepare("DELETE FROM tx_splits WHERE tx_id = ?").bind(l.id),
      db.prepare("DELETE FROM tx_search_index WHERE tx_id = ?").bind(l.id),
      db.prepare("DELETE FROM ai_changes WHERE tx_id = ?").bind(l.id),
      db.prepare("UPDATE tax_obligations SET paid_tx_id = NULL WHERE paid_tx_id = ?").bind(l.id),
      db.prepare("UPDATE receipts SET transaction_id = NULL WHERE transaction_id = ?").bind(l.id),
      db.prepare("DELETE FROM transactions WHERE id = ?").bind(l.id),
      shiftStmt(db, l.account_id, -l.amount, now),
    );
  }
  await db.batch(stmts);
}
