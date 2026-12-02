/**
 * §PLAN-SETTLE — a person says «this charge paid that plan's cycle» (a bill that folds the plan into
 * a larger charge). The cycle state turns paid at the DECLARED price; the plan's own charges, price
 * history and the charge itself stay exactly as they were.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { api } from "../routes/api/index.ts";
import { migratedDb, testEnv, freezeTime, type MemDb } from "./harness.ts";
import { seed, FROZEN_NOW_ISO } from "./fixture.ts";

const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);

function charge(db: MemDb, id: string, amount: number, time: number, planned: number | null): void {
  db.raw.prepare(
    `INSERT INTO transactions (id, account_id, source, time, amount, currency_code, merchant, planned_id, created_at)
     VALUES (?, 'acc-uah', 'mono', ?, ?, 980, 'Cloudflare', ?, ?)`,
  ).run(id, time, amount, planned, time);
}

async function call(db: MemDb, path: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const res = await api.request(path, init, testEnv(db) as never);
  return { status: res.status, body: await res.json() };
}
const put = (db: MemDb, txId: string, plan_id: number | null) => call(db, `/transactions/${txId}/plan-settlement`, {
  method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ plan_id }),
});

test("§PLAN-SETTLE: a cycle paid inside a larger bill", async () => {
  const restore = freezeTime(FROZEN_NOW_ISO); // 2026-05-14
  try {
    const db = migratedDb();
    seed(db);
    db.raw.prepare(
      `INSERT INTO planned_payments (title, kind, period_amount, period, start_date, is_active, currency_code, period_count)
       VALUES ('Cloudflare', 'subscription', 22700, 'month', ?, 1, 980, 1)`,
    ).run(at("2026-01-04T10:00:00Z"));
    const planId = (db.raw.prepare("SELECT id FROM planned_payments WHERE title = 'Cloudflare'").get() as { id: number }).id;
    for (const m of ["02", "03", "04"]) charge(db, `cf-${m}`, -22_700, at(`2026-${m}-04T10:00:00Z`), planId);
    // May's bill: plan + usage, as two charges of neither size — no matcher may claim them.
    charge(db, "cf-usage", -219_521, at("2026-05-09T10:00:00Z"), null);
    charge(db, "cf-part", -18_949, at("2026-05-09T10:01:00Z"), null);

    const stateOf = async () => {
      const list = (await call(db, "/planned/actuals")).body as { id: number; state: { kind: string }; last_amount: number; count: number }[];
      return list.find((p) => p.id === planId)!;
    };
    assert.equal((await stateOf()).state.kind, "late");

    const opts = await call(db, "/transactions/cf-usage/plan-settlement");
    assert.equal(opts.status, 200);
    assert.equal(opts.body.plan, null);
    assert.ok(opts.body.options.some((o: { id: number }) => o.id === planId));

    assert.equal((await put(db, "cf-usage", planId)).status, 200);
    const after = await stateOf();
    assert.equal(after.state.kind, "paid", "the cycle is settled…");
    assert.equal(after.last_amount, 22_700, "…while the price history keeps the plan's own charges");
    assert.equal(after.count, 3);
    const ov = (await call(db, `/planned/${planId}/overview`)).body as { state: { kind: string; paid_amount: number } };
    assert.equal(ov.state.kind, "paid");
    assert.equal(ov.state.paid_amount, 22_700, "settled at the DECLARED price, not the bill's");
    const row = db.raw.prepare("SELECT amount, planned_id FROM transactions WHERE id = 'cf-usage'").get() as { amount: number; planned_id: number | null };
    assert.deepEqual({ ...row }, { amount: -219_521, planned_id: null }, "the operation itself is untouched");

    assert.equal((await put(db, "cf-04", planId)).status, 400, "a plan's own charge cannot settle it again");
    assert.equal((await put(db, "cf-part", 9999)).status, 400, "an unknown plan is refused");
    assert.equal((await call(db, "/transactions/cf-part/plan-settlement", {
      method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ plan_id: "x" }),
    })).status, 400, "a malformed id is refused, not read as «remove»");
    assert.equal((await stateOf()).state.kind, "paid", "…and the refused calls changed nothing");

    assert.equal((await put(db, "cf-usage", null)).status, 200);
    assert.equal((await stateOf()).state.kind, "late");
  } finally { restore(); }
});
