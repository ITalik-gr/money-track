// §PLAN-SETTLE — a person says «this charge paid that plan's cycle» (repo/plan-settlements.ts).
//
// Only for an ordinary outflow that is NOT already the plan's own charge: a row with `planned_id`
// is the plan itself, and settling it as well would count one payment twice in the cycle state.
import type { AppDb } from "../lib/platform/db-shim.ts";
import * as settleRepo from "../repo/plan-settlements.ts";
import type { PlanSettlement } from "../../shared/api/transactions.ts";

export type PlanSettleError =
  | { key: "errTxNotFound"; status: 404 }
  | { key: "errSettleOnlyExpense" | "errSettleLinked" | "errSettlePlan"; status: 400 };

export async function planSettlement(db: AppDb, txId: string): Promise<PlanSettlement | null> {
  const tx = await settleRepo.settleTarget(db, txId);
  if (!tx) return null;
  const [planId, options] = await Promise.all([settleRepo.settlementOf(db, txId), settleRepo.settleOptions(db)]);
  return { plan: options.find((o) => o.id === planId) ?? null, options };
}

export async function setPlanSettlement(
  db: AppDb, txId: string, planId: number | null,
): Promise<{ ok: true } | { ok: false; error: PlanSettleError }> {
  const tx = await settleRepo.settleTarget(db, txId);
  if (!tx) return { ok: false, error: { key: "errTxNotFound", status: 404 } };
  if (planId != null) {
    if (tx.amount >= 0 || tx.is_transfer) return { ok: false, error: { key: "errSettleOnlyExpense", status: 400 } };
    if (tx.planned_id != null) return { ok: false, error: { key: "errSettleLinked", status: 400 } };
    const options = await settleRepo.settleOptions(db);
    if (!options.some((o) => o.id === planId)) return { ok: false, error: { key: "errSettlePlan", status: 400 } };
  }
  await settleRepo.setSettlement(db, txId, planId, Math.floor(Date.now() / 1000));
  return { ok: true };
}
