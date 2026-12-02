/**
 * §MONO-WATCH — monobank switches a webhook off silently; the hourly watch must notice, register
 * it again and re-read the gap. Driven by a stubbed `fetch`: the test asserts on the CALLS made to
 * monobank, because "nothing happened" is exactly the failure this exists to catch.
 */
import test from "node:test";
import assert from "node:assert/strict";
import "../lib/bank/providers/index.ts";
import { watchMonoWebhook } from "../lib/bank/webhook-watch.ts";
import { CURSOR_KEY, type Cursor } from "../lib/bank/backfill.ts";
import { getState, setState } from "../lib/finance/repo.ts";
import { migratedDb, testEnv, freezeTime } from "./harness.ts";
import { seed, FROZEN_NOW_ISO } from "./fixture.ts";
import type { Env } from "../env.ts";

const OUR_URL = "https://money.example/webhook/abc";

function stubMono(webHookUrl: string) {
  const calls: { method: string; path: string; body?: string }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ method: init?.method ?? "GET", path: url.pathname, body: init?.body as string | undefined });
    const body = url.pathname === "/personal/client-info" ? { name: "x", webHookUrl, accounts: [] } : {};
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = real; } };
}

async function monoEnv(): Promise<{ env: Env; scheduled: number[] }> {
  const db = migratedDb();
  seed(db);
  const scheduled: number[] = [];
  const env = {
    ...testEnv(db),
    BANK_CREDENTIALS: { mono: "mono-token" },
    scheduleBackfillStep: (ms: number) => { scheduled.push(ms); },
  } as unknown as Env;
  await setState(env.DB, "webhook_url", OUR_URL);
  return { env, scheduled };
}

test("§MONO-WATCH: a live webhook is left alone", async () => {
  const restoreTime = freezeTime(FROZEN_NOW_ISO);
  const mono = stubMono(OUR_URL);
  try {
    const { env, scheduled } = await monoEnv();
    assert.equal(await watchMonoWebhook(env), "ok");
    assert.deepEqual(mono.calls.map((c) => c.path), ["/personal/client-info"]);
    assert.equal(scheduled.length, 0);
  } finally { mono.restore(); restoreTime(); }
});

test("§MONO-WATCH: a webhook monobank dropped is registered again and the gap re-read", async () => {
  const restoreTime = freezeTime(FROZEN_NOW_ISO);
  const mono = stubMono("");
  try {
    const { env, scheduled } = await monoEnv();
    assert.equal(await watchMonoWebhook(env), "reregistered");
    const set = mono.calls.find((c) => c.path === "/personal/webhook");
    assert.ok(set, "the webhook was not re-registered");
    assert.equal(JSON.parse(set.body!).webHookUrl, OUR_URL);

    const cursor = JSON.parse((await getState(env.DB, CURSOR_KEY))!) as Cursor;
    assert.ok(cursor.total > 0, "no catch-up backfill was started");
    const last = (await env.DB.prepare("SELECT MAX(time) AS t FROM transactions WHERE source = 'mono'")
      .first<{ t: number }>())!.t;
    // Starts a day before the newest bank row — not 90 days back, not at "now".
    assert.equal(Math.min(...cursor.jobs.map((j) => j.from)), Math.min(last - 86_400, Math.floor(Date.now() / 1000) - 2 * 86_400));
    assert.deepEqual(scheduled, [0]);
  } finally { mono.restore(); restoreTime(); }
});

test("§MONO-WATCH: without a registered webhook there is nothing to watch", async () => {
  const mono = stubMono("");
  try {
    const { env } = await monoEnv();
    await setState(env.DB, "webhook_url", "");
    assert.equal(await watchMonoWebhook(env), "skipped");
    assert.equal(mono.calls.length, 0);
  } finally { mono.restore(); }
});
