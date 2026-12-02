/** §XFER-ADOPT and the amount correction of §CASH-BAL. */
import test from "node:test";
import assert from "node:assert/strict";
import { createTransfer } from "../services/transfers.ts";
import { createCashTx, deleteHandTx, setHandAmount } from "../lib/finance/cash.ts";
import { detectTransfers } from "../lib/finance/transfers.ts";
import { migratedDb, testEnv, type MemDb } from "./harness.ts";
import { seed } from "./fixture.ts";
import type { Env } from "../env.ts";

const T = 1_778_000_000;

function setup() {
  const m = migratedDb();
  seed(m);
  for (const t of ["tx_splits", "tx_reimbursements", "ai_changes", "transactions"]) m.raw.prepare(`DELETE FROM ${t}`).run();
  m.raw.prepare(`INSERT INTO accounts (id, type, title, currency_code, balance, credit_limit, is_manual, is_active, updated_at, role, provider)
    VALUES ('acc-cash', 'cash', 'Cash', 980, 500000, 0, 1, 1, ?, 'liquid', 'manual')`).run(T);
  const env = testEnv(m) as unknown as Env;
  return { m, env, db: env.DB };
}
function bankRow(m: MemDb, id: string, amount: number, mcc: number, description: string, time = T + 3600) {
  m.raw.prepare(`INSERT INTO transactions (id, account_id, source, currency_code, time, amount, mcc, merchant, raw_json)
    VALUES (?, 'acc-uah', 'mono', 980, ?, ?, ?, ?, ?)`).run(id, time, amount, mcc, description, JSON.stringify({ description }));
}
const all = (m: MemDb) => m.raw.prepare("SELECT id, account_id, source, amount, transfer_pair_id, user_note FROM transactions ORDER BY amount").all() as
  { id: string; account_id: string; source: string; amount: number; transfer_pair_id: string | null; user_note: string | null }[];
const cash = (m: MemDb) => (m.raw.prepare("SELECT balance FROM accounts WHERE id = 'acc-cash'").get() as { balance: number }).balance;
const toCard = { from_account_id: "acc-cash", to_account_id: "acc-uah", amount: 200_000, time: T, user_note: "deposit" };

test("the bank row arriving after a typed cash → card transfer replaces its card leg", async () => {
  const { m, env, db } = setup();
  const made = await createTransfer(db, toCard);
  assert.ok(made.ok);
  bankRow(m, "mono-1", 200_000, 4829, "Поповнення через термінал");
  await detectTransfers(env);
  const rows = all(m);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.source).sort(), ["manual", "mono"]);
  const bank = rows.find((r) => r.id === "mono-1")!;
  assert.equal(bank.transfer_pair_id, made.pair_id);
  assert.equal(bank.user_note, "deposit");
  assert.equal(cash(m), 300_000);
});

test("the bank row arriving first is adopted as the transfer is typed", async () => {
  const { m, db } = setup();
  bankRow(m, "mono-1", -200_000, 6011, "Банкомат", T - 600);
  const made = await createTransfer(db, { from_account_id: "acc-uah", to_account_id: "acc-cash", amount: 200_000, time: T });
  assert.ok(made.ok);
  assert.equal(made.ids[0], "mono-1");
  assert.equal(all(m).length, 2);
  assert.equal(cash(m), 700_000);
});

test("an equal purchase, a far date or another amount is not swallowed", async () => {
  const { m, env, db } = setup();
  await createTransfer(db, { from_account_id: "acc-uah", to_account_id: "acc-cash", amount: 200_000, time: T });
  bankRow(m, "shop", -200_000, 5411, "Сільпо");
  bankRow(m, "late", -200_000, 6011, "Банкомат", T + 5 * 86400);
  bankRow(m, "other", -200_100, 6011, "Банкомат");
  await detectTransfers(env);
  assert.equal(all(m).filter((r) => r.source === "manual").length, 2);
});

test("deleting the typed side of an adopted pair keeps the bank row and returns the cash", async () => {
  const { m, env, db } = setup();
  await createTransfer(db, toCard);
  bankRow(m, "mono-1", 200_000, 4829, "Поповнення через термінал");
  await detectTransfers(env);
  const leg = all(m).find((r) => r.source === "manual")!;
  assert.equal(await setHandAmount(db, leg.id, 150_000), "bank_pair");
  assert.equal(await deleteHandTx(db, "mono-1"), "not_hand_entered");
  assert.equal(await deleteHandTx(db, leg.id), "ok");
  assert.deepEqual(all(m).map((r) => [r.id, r.transfer_pair_id]), [["mono-1", null]]);
  assert.equal(cash(m), 500_000);
});

test("a corrected amount keeps the direction and moves the cash balance by the difference", async () => {
  const { m, db } = setup();
  const id = await createCashTx(db, { amount: -20_000, time: T });
  assert.equal(await setHandAmount(db, id, 35_000), "ok");
  assert.equal(all(m)[0]!.amount, -35_000);
  assert.equal(cash(m), 465_000);
  assert.equal(await setHandAmount(db, id, -5), "bad_amount");
  bankRow(m, "mono-1", -100, 5411, "Сільпо");
  assert.equal(await setHandAmount(db, "mono-1", 200), "not_hand_entered");
});

test("a typed transfer changes on both legs at once", async () => {
  const { m, db } = setup();
  const made = await createTransfer(db, toCard);
  assert.ok(made.ok);
  assert.equal(await setHandAmount(db, made.ids[0]!, 120_000), "ok");
  assert.deepEqual(all(m).map((r) => r.amount), [-120_000, 120_000]);
  assert.equal(cash(m), 380_000);
});
