// §PLAN-SETTLE — «this operation paid that plan's cycle», said by a person (migration 0062).
//
// Read by the plan's cycle state only (`planState`, the feed's missed-payment check), and always
// at the plan's DECLARED price: the operation itself is a bill that merely contains the plan, so
// its own amount must not reach price history, «already paid» or the canon. That is why this is
// a table of its own and not `transactions.planned_id`.
import type { AppDb } from "../lib/platform/db-shim.ts";
import type { PlanSettleOption } from "../../shared/api/transactions.ts";
import type { LinkedCharge } from "../lib/finance/plan-state.ts";

/** What a settlement contributes to `planState`: the operation's time, the plan's own price. */
export async function settledChargesSince(
  db: AppDb, since: number,
): Promise<({ plan_id: number } & LinkedCharge)[]> {
  const r = await db.prepare(
    `SELECT s.plan_id, t.time, COALESCE(p.period_amount, 0) AS amount, p.currency_code
     FROM plan_settlements s
     JOIN transactions t ON t.id = s.tx_id
     JOIN planned_payments p ON p.id = s.plan_id
     WHERE t.time >= ?`,
  ).bind(since).all<{ plan_id: number } & LinkedCharge>();
  return r.results ?? [];
}

/** The same, for one plan (its subscription page). */
export async function settledChargesFor(db: AppDb, planId: number): Promise<LinkedCharge[]> {
  const r = await db.prepare(
    `SELECT t.time, COALESCE(p.period_amount, 0) AS amount, p.currency_code
     FROM plan_settlements s
     JOIN transactions t ON t.id = s.tx_id
     JOIN planned_payments p ON p.id = s.plan_id
     WHERE s.plan_id = ?`,
  ).bind(planId).all<LinkedCharge>();
  return r.results ?? [];
}

/** Whether a person said a cycle from `since` on was paid. */
export async function settledSince(db: AppDb, planId: number, since: number): Promise<boolean> {
  const r = await db.prepare(
    `SELECT 1 AS ok FROM plan_settlements s JOIN transactions t ON t.id = s.tx_id
     WHERE s.plan_id = ? AND t.time >= ? LIMIT 1`,
  ).bind(planId, since).first<{ ok: number }>();
  return !!r;
}

/** The operation as the settle rules need it, or null when it does not exist. */
export async function settleTarget(
  db: AppDb, txId: string,
): Promise<{ amount: number; is_transfer: number; planned_id: number | null } | null> {
  return db.prepare("SELECT amount, is_transfer, planned_id FROM transactions WHERE id = ?")
    .bind(txId).first<{ amount: number; is_transfer: number; planned_id: number | null }>();
}

/** Active outflow plans — the only ones a charge can settle. */
export async function settleOptions(db: AppDb): Promise<PlanSettleOption[]> {
  const r = await db.prepare(
    `SELECT id, title, period_amount, COALESCE(currency_code, 980) AS currency_code
     FROM planned_payments WHERE is_active = 1 AND COALESCE(kind, '') <> 'income'
     ORDER BY title`,
  ).all<PlanSettleOption>();
  return r.results ?? [];
}

export async function settlementOf(db: AppDb, txId: string): Promise<number | null> {
  const r = await db.prepare("SELECT plan_id FROM plan_settlements WHERE tx_id = ?")
    .bind(txId).first<{ plan_id: number }>();
  return r?.plan_id ?? null;
}

/** Replace this operation's settlement; `null` removes it. */
export async function setSettlement(db: AppDb, txId: string, planId: number | null, now: number): Promise<void> {
  if (planId == null) {
    await db.prepare("DELETE FROM plan_settlements WHERE tx_id = ?").bind(txId).run();
    return;
  }
  await db.prepare(
    `INSERT INTO plan_settlements (tx_id, plan_id, created_at) VALUES (?, ?, ?)
     ON CONFLICT(tx_id) DO UPDATE SET plan_id = excluded.plan_id, created_at = excluded.created_at`,
  ).bind(txId, planId, now).run();
}
