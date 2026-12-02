/**
 * §MONO-WATCH — notice that monobank stopped delivering, re-register, and re-read the gap.
 *
 * monobank switches a webhook OFF after three failed deliveries (no 200 within ~5 s, retried after
 * 60 s and 600 s) and tells nobody: `client-info` simply comes back with an empty `webHookUrl`.
 * The app had no other way in — no polling for a bank that pushes — so on 2026-11-29 the feed went
 * quiet and stayed quiet: no error, no stale marker, just «you spent nothing», which is the most
 * believable wrong answer a finance app can give.
 *
 * So once an hour, for a user with a linked monobank token and a registered webhook: ask monobank
 * where it delivers; if that is not our URL, register it again and start a catch-up backfill from
 * just before the last bank row, so the operations of the outage arrive too.
 */
import type { Env } from "../../env.ts";
import { getState } from "../finance/repo.ts";
import { getClientInfo, setWebhook } from "./mono.ts";
import { bankCredential, noteCredential } from "./credentials.ts";
import { backfillPending, startBackfill } from "./backfill.ts";
import { lastBankRowTime } from "../../repo/connections.ts";

const DAY = 86_400;

export type WatchResult = "skipped" | "ok" | "reregistered";

export async function watchMonoWebhook(env: Env): Promise<WatchResult> {
  const token = bankCredential(env, "mono");
  const url = await getState(env.DB, "webhook_url");
  if (!token || !url) return "skipped";

  let info;
  try {
    info = await getClientInfo(token);
  } catch (e) {
    await noteCredential(env.DB, "mono", e);
    throw e;
  }
  if (info.webHookUrl === url) return "ok";

  await setWebhook(token, url);
  await noteCredential(env.DB, "mono");
  await startCatchUp(env);
  return "reregistered";
}

/**
 * Re-read the statement from a day before the newest bank row (a row can arrive late, and a
 * re-read row is refreshed, never duplicated — §INGEST-WRITE). Never over a backfill already
 * running: its cursor would be replaced and the rest of that run lost.
 */
export async function startCatchUp(env: Env): Promise<boolean> {
  if (await backfillPending(env.DB)) return false;
  const now = Math.floor(Date.now() / 1000);
  const last = await lastBankRowTime(env.DB, "mono");
  const from = Math.min(last != null ? last - DAY : now - 31 * DAY, now - 2 * DAY);
  const cursor = await startBackfill(env, from);
  if (!cursor.total) return false;
  await env.scheduleBackfillStep?.(0);
  return true;
}
