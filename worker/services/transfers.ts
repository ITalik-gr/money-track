// Manual transfer between two of the user's own accounts — moved out of the route so the route
// stays transport (≤ 400 lines) and the balance move sits next to the write it belongs to.
//
// Written as a PAIR with a shared `transfer_pair_id`, because that is the canonical definition of
// "one movement between my accounts" (§Інваріанти) — it is the single thing `SPEND_WHERE` looks
// at to keep the money out of spending, and the only marker the list uses to collapse the two
// legs into one row. Setting `is_transfer = 1` alone would NOT do it: five separate code paths
// set that flag and none of them produces a pair, so the movement would show up as an expense
// plus an unexplained income.
//
// Cross-currency is explicit, never guessed: `transactions.currency_code` is the ACCOUNT's
// currency, so moving ₴ into a $ account needs both numbers. Converting one into the other at
// today's rate would silently invent an exchange rate the user never got.
import type { AppDb } from "../lib/platform/db-shim.ts";
import * as accountsRepo from "../repo/accounts.ts";
import * as txRepo from "../repo/transactions.ts";
import { moveManualBalances } from "../lib/finance/cash.ts";
import { adoptManualLegs } from "../lib/finance/transfer-adopt.ts";

export type TransferBody = {
  from_account_id?: string; to_account_id?: string;
  amount?: number; to_amount?: number; time?: number; user_note?: string;
};
export type TransferError = "errTransferAccounts" | "errTransferAmount" | "errTransferToAmount";

export async function createTransfer(
  db: AppDb, b: TransferBody,
): Promise<{ ok: true; pair_id: string; ids: string[] } | { ok: false; error: TransferError }> {
  const fail = (error: TransferError) => ({ ok: false as const, error });
  const from = b.from_account_id, to = b.to_account_id;
  const amount = Math.round(Number(b.amount));
  if (!from || !to || from === to) return fail("errTransferAccounts");
  if (!Number.isFinite(amount) || amount <= 0) return fail("errTransferAmount");

  const byId = new Map((await accountsRepo.currenciesFor(db, [from, to])).map((a) => [a.id, a]));
  const src = byId.get(from), dst = byId.get(to);
  if (!src || !dst) return fail("errTransferAccounts");

  const toAmount = dst.currency_code === src.currency_code ? amount : Math.round(Number(b.to_amount));
  if (!Number.isFinite(toAmount) || toAmount <= 0) return fail("errTransferToAmount");

  const pair = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  const time = b.time ?? now;
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  await txRepo.insertTransferPair(db, [
    { id: ids[0]!, account_id: from, time, amount: -amount, currency_code: src.currency_code },
    { id: ids[1]!, account_id: to, time, amount: toAmount, currency_code: dst.currency_code },
  ], pair, b.user_note?.trim() || null, now);
  // §CASH-BAL: «took 2 000 from the card as cash» must leave the cash account 2 000 fuller —
  // a leg on a manual account moves its balance; a bank leg is skipped by the statement itself.
  await moveManualBalances(db, [{ account_id: from, delta: -amount }, { account_id: to, delta: toAmount }]);
  // §XFER-ADOPT: the bank is usually FIRST — its row may already be waiting for this pair.
  const adopted = await adoptManualLegs(db);
  return { ok: true, pair_id: pair, ids: ids.map((id) => adopted.get(id) ?? id) };
}
