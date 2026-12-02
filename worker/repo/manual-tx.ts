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

/** Whether any of the rows is divided into category parts (§SPLIT) — parts sum to the amount. */
export async function hasSplitRows(db: AppDb, ids: string[]): Promise<boolean> {
  return !!(await db.prepare(`SELECT 1 FROM tx_splits WHERE tx_id IN (${ids.map(() => "?").join(",")}) LIMIT 1`)
    .bind(...ids).first());
}

/** New amounts and the matching moves of the manual balances, in one batch. */
export async function setHandAmounts(
  db: AppDb, changes: { id: string; account_id: string; amount: number; delta: number }[], now: number,
): Promise<void> {
  await db.batch(changes.flatMap((c) => [
    db.prepare("UPDATE transactions SET amount = ? WHERE id = ?").bind(c.amount, c.id),
    shiftStmt(db, c.account_id, c.delta, now),
  ]));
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
  for (const l of legs) stmts.push(...removeRowStmts(db, l.id), shiftStmt(db, l.account_id, -l.amount, now));
  // A surviving leg (the bank's side of a mixed pair) stays a transfer, but is no longer paired.
  for (const pair of new Set(legs.map((l) => l.transfer_pair_id).filter(Boolean))) {
    stmts.push(db.prepare("UPDATE transactions SET transfer_pair_id = NULL WHERE transfer_pair_id = ?").bind(pair));
  }
  await db.batch(stmts);
}

function removeRowStmts(db: AppDb, id: string) {
  return [
    db.prepare("DELETE FROM transaction_tags WHERE transaction_id = ?").bind(id),
    db.prepare("DELETE FROM tx_splits WHERE tx_id = ?").bind(id),
    db.prepare("DELETE FROM tx_search_index WHERE tx_id = ?").bind(id),
    db.prepare("DELETE FROM ai_changes WHERE tx_id = ?").bind(id),
    db.prepare("UPDATE tax_obligations SET paid_tx_id = NULL WHERE paid_tx_id = ?").bind(id),
    db.prepare("UPDATE receipts SET transaction_id = NULL WHERE transaction_id = ?").bind(id),
    db.prepare("DELETE FROM transactions WHERE id = ?").bind(id),
  ];
}

// ---- §XFER-ADOPT ---------------------------------------------------------------

export interface AdoptCandidate {
  manual_id: string; pair_id: string; bank_id: string;
  mcc: number | null; is_transfer: number; description: string | null;
}

/**
 * Hand-written transfer legs next to a feed or file row that may be the same money: same account,
 * same signed amount and currency, within `windowS`. Closest in time first. A row the person has
 * already built on (split, compensation, plan link) is never a candidate.
 */
export async function adoptCandidates(db: AppDb, windowS: number): Promise<AdoptCandidate[]> {
  const hand = HAND_SOURCES.map(() => "?").join(",");
  const r = await db.prepare(
    `SELECT m.id AS manual_id, m.transfer_pair_id AS pair_id, b.id AS bank_id, b.mcc, b.is_transfer,
            COALESCE(json_extract(b.raw_json, '$.description'), b.comment, b.merchant) AS description
     FROM transactions m
     JOIN transactions b ON b.account_id = m.account_id AND b.amount = m.amount
       AND b.currency_code = m.currency_code AND b.time BETWEEN m.time - ? AND m.time + ?
     WHERE m.source = 'manual' AND m.transfer_pair_id IS NOT NULL
       AND b.source NOT IN (${hand}) AND b.transfer_pair_id IS NULL AND b.planned_id IS NULL
       AND m.reimbursed = 0 AND m.reimburses_total = 0 AND b.reimbursed = 0 AND b.reimburses_total = 0
       AND NOT EXISTS (SELECT 1 FROM tx_splits s WHERE s.tx_id IN (m.id, b.id))
     ORDER BY ABS(b.time - m.time), m.id, b.id`,
  ).bind(windowS, windowS, ...HAND_SOURCES).all<AdoptCandidate>();
  return r.results ?? [];
}

/**
 * The bank row takes the hand leg's place in the pair, keeping what the person wrote on it. No
 * balance moves: a bank states its own, and on a manual account fed by files the typed leg has
 * already put the money there while a file never moves a balance (§CASH-BAL).
 */
export async function adoptLeg(db: AppDb, c: AdoptCandidate): Promise<void> {
  await db.batch([
    db.prepare(
      `UPDATE transactions SET transfer_pair_id = ?, is_transfer = 1,
         user_note = COALESCE(user_note, (SELECT user_note FROM transactions WHERE id = ?)),
         event_id = COALESCE(event_id, (SELECT event_id FROM transactions WHERE id = ?))
       WHERE id = ?`,
    ).bind(c.pair_id, c.manual_id, c.manual_id, c.bank_id),
    ...removeRowStmts(db, c.manual_id),
  ]);
}
