// Shared finance logic called by both the HTTP API and the Telegram bot: the own-funds summary
// (§5, credit limit) and recent transactions. Hand entry (cash) lives in `cash.ts` (§CASH-BAL).
import type { Env } from "../../env.ts";
import { ownFundsMinor, debtMinor } from "../../../shared/own-funds.ts";
import type { AppDb } from "../platform/db-shim.ts";
import { getRates, toBaseMinor } from "./money.ts";

export interface Summary {
  byCurrency: { currency_code: number; own: number }[];
  totalUAH: number;
  credit: { accountId: string; limit: number; own: number; debt: number } | null;
}

// Net-worth summary with §5 credit-limit handling: mono card balance includes the
// credit limit, so own funds = balance − creditLimit; convert to UAH via cached rates.
export async function computeSummary(env: Env): Promise<Summary> {
  const accounts = await env.DB.prepare(
    "SELECT id, type, balance, credit_limit, currency_code FROM accounts WHERE is_active = 1",
  ).all<{ id: string; type: string; balance: number; credit_limit: number; currency_code: number }>();

  const byCurrency = new Map<number, number>();
  let credit: Summary["credit"] = null;
  const rates = await getRates(env);

  for (const a of accounts.results ?? []) {
    const creditLimit = a.credit_limit ?? 0;
    const own = ownFundsMinor(a.balance, creditLimit);
    byCurrency.set(a.currency_code, (byCurrency.get(a.currency_code) ?? 0) + own);
    if (creditLimit > 0 && a.type === "black") {
      // §BASE-CUR: the card's three figures are ROLLED UP like the total, not left in the card's
      // own currency — the banner prints them under one sign, so one un-converted number there
      // would be a limit and a debt in different units sitting next to each other.
      const conv = (v: number) => toBaseMinor(v, a.currency_code, rates);
      credit = {
        accountId: a.id, limit: conv(creditLimit), own: conv(own),
        debt: conv(debtMinor(a.balance, creditLimit)),
      };
    }
  }

  let totalUAH = 0;
  for (const [code, own] of byCurrency) {
    totalUAH += toBaseMinor(own, code, rates);
  }

  return {
    byCurrency: [...byCurrency].map(([currency_code, own]) => ({ currency_code, own })),
    totalUAH: Math.round(totalUAH),
    credit,
  };
}

export interface RecentTx {
  id: string;
  time: number;
  amount: number;
  currency_code: number;
  merchant: string | null;
  comment: string | null;
  category_name: string | null;
  is_transfer: number;
}

// Latest settled transactions (excludes holds) — for /last and quick lists.
export async function recentTransactions(db: AppDb, limit = 10): Promise<RecentTx[]> {
  const rows = await db.prepare(
    `SELECT t.id, t.time, t.amount, t.currency_code, t.merchant, t.comment, t.is_transfer,
            c.name AS category_name
     FROM transactions t
     LEFT JOIN categories c ON c.id = t.category_id
     WHERE t.hold = 0
     ORDER BY t.time DESC LIMIT ?`,
  ).bind(limit).all<RecentTx>();
  return rows.results ?? [];
}

/**
 * Скільки доходу лишилось — ЄДИНЕ визначення.
 *
 * It lives here rather than in `stats.ts` for the reason `stats.ts` is at its C3 ceiling: that
 * file is the SQL canon, and a pure two-argument ratio is not SQL. This module already exists to
 * hold finance computations with more than one caller.
 *
 * The report has quoted `savings_rate_pct` to the model since 2026-07 and no screen ever showed
 * it, so the app could tell an AI that a month kept 4% and had no way to say so to the person
 * whose month it was — while the Trends strip computed its own copy in the client. Three places,
 * one ratio: the shape §CUR-PLAN and §REFUND both grew out of.
 *
 * ⚠️ `null` when there was no income, not 0. «0% заощаджено» is a verdict about a month, and a
 * month with no income supports no verdict — it is a month to look at, not to grade.
 */
export function savingsRatePct(income: number, spend: number): number | null {
  return income > 0 ? Math.round(((income - spend) / income) * 100) : null;
}
