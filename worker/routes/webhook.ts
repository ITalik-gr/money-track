// Monobank webhook — the handler half. Runs INSIDE the user's Durable Object.
//
// Authentication happened in the Worker, which verified the signed path segment and resolved
// which user it belongs to before forwarding the request here (see `index.ts`). By the time
// this file runs, `c.env.DB` is already the right person's database, so there is nothing left
// to check: re-checking a secret here would be checking it against the wrong thing anyway,
// since the secret is per-user and this object holds no notion of "the" secret.
import { Hono } from "hono";
import type { Env } from "../env.ts";
import type { MonoStatementItem } from "../lib/bank/mono.ts";
import { upsertMonoTx } from "../lib/finance/repo.ts";
import { applyEventBalance } from "../repo/accounts.ts";

interface WebhookEvent {
  type: string;
  data: {
    account: string;
    statementItem: MonoStatementItem;
  };
}

export const webhook = new Hono<{ Bindings: Env }>();

// Mono validation ping — must return a bare 200. Answered by the Worker without waking the
// Durable Object; this route exists only so a stray GET here is not a 404.
webhook.get("/:token", (c) => c.text("ok", 200));

webhook.post("/:token", async (c) => {
  let body: WebhookEvent;
  try {
    body = await c.req.json<WebhookEvent>();
  } catch {
    return c.text("bad json", 400);
  }

  if (body.type !== "StatementItem" || !body.data?.statementItem) {
    // Tolerate unknown event shapes; ack so mono doesn't retry forever.
    return c.text("ignored", 200);
  }

  const { account, statementItem } = body.data;
  await upsertMonoTx(c.env.DB, account, statementItem);

  // Keep the account balance fresh from the event's post-transaction balance.
  await applyEventBalance(c.env.DB, account, statementItem.balance, Math.floor(Date.now() / 1000));

  /**
   * §MONO-WATCH: everything after the write runs AFTER the answer. monobank waits ~5 s for a 200
   * and switches the webhook off after three misses; the enrichment below can call Jev and then
   * Claude — the likely way the feed went silent on 2026-11-29 (webhook found unregistered). The row and the balance are stored
   * above — the rest is best-effort and may finish after monobank has its 200.
   */
  const origin = new URL(c.req.url).origin;
  const env = c.env;
  c.executionCtx.waitUntil(
    (async () => {
      // Pair this event with its counterpart if it's an internal card-to-card transfer.
      try {
        const { detectTransfers } = await import("../lib/finance/transfers.ts");
        await detectTransfers(env);
      } catch {
        /* transfer detection is best-effort */
      }
      /*
       * §ENRICH-GATE — hybrid AI: ask about what is genuinely unknown, and only that. Own-money
       * movements and the everyday MCCs are skipped, a merchant already enriched has its verdict
       * COPIED, and only a genuinely new charge is paid for (see enrich-gate.ts). Holds are
       * enriched too: they count as spending, so they need a category at once.
       */
      try {
        const { enrichAfterIngest } = await import("../lib/ai/enrich-gate.ts");
        await enrichAfterIngest(env, statementItem.id);
      } catch {
        /* the daily §AI-CATCHUP pass files what this missed */
      }
      // §F2 step 2: per-transaction TG alert, after the category is known.
      try {
        const { maybeAlertTransaction } = await import("../lib/messaging/alert.ts");
        await maybeAlertTransaction(env, statementItem.id, origin);
      } catch {
        /* alert is best-effort */
      }
    })(),
  );

  return c.text("ok", 200);
});
