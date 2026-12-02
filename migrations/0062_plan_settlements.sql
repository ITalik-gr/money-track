-- §PLAN-SETTLE: «this operation paid that plan's cycle», said by a person.
--
-- A biller sometimes folds the subscription into a larger charge (Cloudflare: $5 Workers Paid plus
-- usage, taken as two card charges of neither size). No matcher can find that — the amount gate is
-- the very thing that keeps a plan from swallowing unrelated purchases — so the plan reported the
-- cycle as missed.
--
-- Not `transactions.planned_id`, on purpose: that column says «this operation IS the plan», and
-- price history, «already paid», the envelope's committed share and the cash projection all read
-- it. A 2 195 ₴ usage bill written there would announce a 10× price rise and move spend out of
-- «ordinary». A settlement is read by the plan's cycle state alone, at the plan's declared price.
CREATE TABLE IF NOT EXISTS plan_settlements (
  tx_id TEXT PRIMARY KEY,              -- one operation settles at most one plan
  plan_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_plan_settlements_plan ON plan_settlements(plan_id);
