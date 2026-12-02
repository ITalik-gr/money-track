// One Durable Object per user: holds that user's entire finance database.
//
// WHY a DO instead of `user_id` columns (PLATFORM.md §2): isolation becomes physical rather
// than a filter every query has to remember. There is no `WHERE user_id` to forget, and the
// canonical SQL in `lib/stats.ts` — dozens of queries built on STATS_JOINS/SPEND_WHERE —
// stays byte-identical, reached through the D1-shaped facade in `lib/db-shim.ts`.
import { DurableObject } from "cloudflare:workers";
import { DoDatabase, type AppDb } from "../lib/platform/db-shim.ts";
import { runMigrations } from "./migrate.ts";
import { userApp } from "../user-app.ts";
import { getSecret } from "../lib/platform/secrets.ts";
import { OWNER_HEADER, USER_HEADER, localeFromHeader, currencyFromHeader } from "../lib/platform/forward.ts";
import type { ImportReport } from "./import-legacy.ts";
import type { RestoreReport } from "./restore.ts";
import type { Env } from "../env.ts";

export class UserDO extends DurableObject<Env> {
  /** `env.DB` replacement for everything running inside this object. */
  readonly db: AppDb;
  private readonly raw: DoDatabase;
  private credentials: { MONO_TOKEN: string; ANTHROPIC_API_KEY: string; PRIVAT: string; JEV_API_KEY: string; JEV_SHARED: boolean } | null = null;
  /** null = not looked up yet in this isolate. See `rememberOwner`. */
  private ownerFlag: boolean | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.raw = new DoDatabase(ctx);
    this.db = this.raw;
    // Schema must exist before any request is served, and `blockConcurrencyWhile` is the
    // only thing that guarantees it: the DO can be created by a concurrent burst of
    // requests, and without the gate the second one would hit half-built tables.
    ctx.blockConcurrencyWhile(async () => {
      runMigrations(ctx.storage.sql);
    });
  }

  /**
   * Serves a forwarded API request against THIS user's database.
   *
   * The Worker authenticates, resolves `userId` and forwards the untouched Request here; the
   * application then runs with `env.DB` pointing at local SQLite, so no query crosses the
   * network. See `user-app.ts` for why the handlers live in here rather than in the Worker.
   */
  override async fetch(request: Request): Promise<Response> {
    // Hono wants an ExecutionContext; a DO has the equivalent on its state. `waitUntil` here
    // keeps the object alive until background work settles, which is what the callers assume.
    const execCtx = {
      waitUntil: (p: Promise<unknown>) => this.ctx.waitUntil(p),
      passThroughOnException: () => {},
      props: {},
    } as unknown as ExecutionContext;
    // Only the Worker can reach this object, and it overwrites both headers rather than merging
    // them, so neither the user id nor the owner flag can be spoofed by a client.
    const isOwner = request.headers.get(OWNER_HEADER) === "1";
    // Remember it: `alarm()` (the paced backfill) runs with no request and therefore no header,
    // but it needs the same credentials the request that started it had. Only this
    // Worker-authenticated path ever writes the flag.
    if (isOwner) await this.rememberOwner();
    // The reader's language rides along per request (see `forward.ts`): the stored preference is
    // the fallback, not the answer, because it is unset for everyone who never opened Settings.
    const env = await this.appEnv(
      request.headers.get(USER_HEADER) ?? undefined, isOwner,
      localeFromHeader(request), currencyFromHeader(request),
    );
    return userApp.fetch(request, env, execCtx);
  }

  /**
   * Every binding the application expects, with the database and the credentials swapped for
   * this user's own.
   *
   * Swapping `env` rather than threading arguments through ~427 database call sites and ~40
   * API-key checks is what keeps the whole multi-user migration mechanical: not one handler
   * and not one SQL string had to be edited.
   */
  private async appEnv(
    userId?: string, isOwner = false, uiLocale?: "uk" | "en", uiCurrency?: number,
  ): Promise<Env> {
    const creds = await this.userCredentials(isOwner);
    // Demo sandbox: run AI on the dedicated demo key (P4.3), and null out the mono token so a
    // sandbox can never reach the real bank even if a guard were ever missed (it also never has a
    // user of its own). The spend caps + forced-Haiku still apply on top (see lib/demo.ts).
    const isDemo = (userId ?? "").startsWith("demo:");
    if (isDemo && !this.env.DEMO_ANTHROPIC_KEY) {
      // Loud on purpose: without the dedicated key, strangers' demo AI is billed to the OWNER's
      // key, and the only thing between them and the invoice is lib/demo.ts's caps. The fallback
      // is kept (a demo with no AI at all shows less than the app does), but it must be visible.
      console.warn("[demo] DEMO_ANTHROPIC_KEY is not set — demo AI falls back to the platform key");
    }
    // The platform key is named explicitly here, not inherited from `creds`: a demo is never the
    // owner, so the owner-only fallback above gives it nothing. Keeping this fallback is a
    // deliberate product call — a demo with no AI shows less than the app does — and it is the
    // one place strangers can reach our billing, which is why lib/demo.ts caps it in dollars.
    const demoOverride = isDemo
      ? { ANTHROPIC_API_KEY: this.env.DEMO_ANTHROPIC_KEY || this.env.ANTHROPIC_API_KEY || "", MONO_TOKEN: "", JEV_API_KEY: "", JEV_SHARED: false }
      : {};
    return {
      ...this.env,
      DB: this.db,
      ...creds,
      ...demoOverride,
      USER_ID: userId,
      IS_OWNER: isOwner,
      // Bank credentials keyed by provider, resolved once here. A demo has none — `demoOverride`
      // blanks the token above, and an empty string must not read as "linked".
      BANK_CREDENTIALS: {
        ...(!isDemo && creds.MONO_TOKEN ? { mono: creds.MONO_TOKEN } : {}),
        ...(!isDemo && creds.PRIVAT ? { privat: creds.PRIVAT } : {}),
      },
      UI_LOCALE: uiLocale,
      UI_CURRENCY: uiCurrency,
      onSecretsChanged: () => this.invalidateCredentials(),
      // Both of these used to be `setAlarm` calls at the call site. They now record WHEN the
      // work is owed and let `armAlarm` pick the earliest — the object has one alarm and more
      // than one claimant on it (§A6).
      scheduleBackfillStep: async (delayMs: number) => {
        const { setState } = await import("../lib/finance/repo.ts");
        await setState(this.db, UserDO.BACKFILL_NEXT_KEY, String(Date.now() + delayMs));
        await this.armAlarm();
      },
      scheduleWork: () => this.armAlarm(),
    };
  }

  /**
   * What this object can say about itself for the owner's admin screen (directory migration 0004).
   *
   * Volume only, never value. The owner administers accounts; they do not get to read other
   * people's money, and an RPC that returned balances would make that a one-line change away.
   * Cheap enough (three COUNTs) to run from the daily cron fan-out that already wakes the object.
   */
  async selfStats(): Promise<{ tx_count: number; accounts_count: number; has_mono_key: boolean; has_ai_key: boolean }> {
    const one = async (sql: string) => (await this.db.prepare(sql).first<{ n: number }>())?.n ?? 0;
    return {
      tx_count: await one("SELECT COUNT(*) AS n FROM transactions"),
      accounts_count: await one("SELECT COUNT(*) AS n FROM accounts"),
      has_mono_key: (await one("SELECT COUNT(*) AS n FROM user_secrets WHERE name = 'MONO_TOKEN'")) > 0,
      has_ai_key: (await one("SELECT COUNT(*) AS n FROM user_secrets WHERE name = 'ANTHROPIC_API_KEY'")) > 0,
    };
  }

  /**
   * Scheduled work for THIS user, one tick of the hourly cron fan-out.
   *
   * Two passes, and the split is the point (§DIGEST-HOUR):
   *
   *   • INFRA — once a day at a fixed hour, the same one the old `daily` cron used. Rates,
   *     the goal autofill, the semantic index, job retention: work nobody reads the moment it
   *     happens, so the clock it runs on is ours to choose.
   *   • DIGEST — at the hour THIS user asked to be spoken to. Everything whose output is a
   *     sentence the person reads: the regulation watch, the two model passes that file what the
   *     app failed to file, the weekly and monthly reports, and the feed itself.
   *
   * Before 2026-09-20 there was no such thing as the user's hour: the crons fired at 04:00 and
   * 06:00 UTC, so the weekly report and the morning's budget breaches all landed at 07:01 Kyiv.
   *
   * Every branch is isolated: a thrown report generator must not stop notifications from being
   * written. That rule predates multi-user — it is why the old `scheduled()` wrapped each job
   * in its own try/catch — and the fan-out keeps it, returning the failures instead of
   * swallowing them so the cron log says which user's which job broke.
   *
   * `ratesJson` comes from the shared cache: rates are a fact about the world, so the Worker
   * fetches them once and every object copies the value into its own `app_state`.
   */
  async runCron(tick: { infra: boolean }, ratesJson: string | null, isOwner = false): Promise<{ ran: string[]; failed: string[] }> {
    // `isOwner` comes from the directory row the fan-out already read — the deployment-wide
    // API keys are the owner's, so only the owner's cron may use them (see `userCredentials`).
    const env = await this.appEnv(undefined, isOwner || (await this.storedOwnerFlag()));
    const now = Math.floor(Date.now() / 1000);
    const ran: string[] = [];
    const failed: string[] = [];
    const step = async (name: string, fn: () => Promise<unknown>) => {
      try {
        await fn();
        ran.push(name);
      } catch (e) {
        failed.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    };

    // Is this the tick that speaks to this person today? Asked BEFORE anything runs, because the
    // answer decides whether the expensive half of the pass happens at all.
    const { digestDueNow, markDigestRan } = await import("../lib/messaging/digest.ts");
    let digest = false;
    try {
      digest = await digestDueNow(env, now);
    } catch (e) {
      // An unreadable preference must not mean permanent silence: fall back to speaking on the
      // infra tick, which is exactly the old behaviour.
      failed.push(`digest_hour: ${e instanceof Error ? e.message : String(e)}`);
      digest = tick.infra;
    }
    // §MONO-WATCH — every hour, before the early return: a webhook monobank switched off loses
    // every operation until someone notices, and an hour is the longest the feed may stay quiet.
    await step("mono_watch", async () => {
      const { watchMonoWebhook } = await import("../lib/bank/webhook-watch.ts");
      await watchMonoWebhook(env);
    });

    if (!tick.infra && !digest) return { ran, failed };

    if (ratesJson) {
      await step("rates", async () => {
        const { setState } = await import("../lib/finance/repo.ts");
        await setState(this.db, "rates", ratesJson);
        // Snapshot the daily rate BEFORE anything reads it: the net-worth history recomputes
        // past points with the rate of their day, and one missed day is a permanent hole.
        const { snapshotRates } = await import("../lib/finance/money.ts");
        await snapshotRates(this.db);
      });
    }

    // §BUDGET-MEMORY: close the month that just ended, so its leftover (or its overspend) can
    // reach the envelope now open. BEFORE anything that reads a budget — the feed's budget events
    // and the monthly report both go through `budgetStatus`, and on the 1st they would otherwise
    // speak about envelopes that have not yet received their carry.
    //
    // ⚠️ Runs on BOTH passes, not just the infra one. It used to sit inside the daily block, which
    // was safe only while the report crons fired after it; the user's digest hour can be any hour
    // of the day, including one before the infra tick, so the ordering that made this correct no
    // longer exists. It is idempotent (INSERT OR IGNORE) and costs one indexed lookup.
    await step("close_budget_month", async () => {
      const { closeBudgetMonths } = await import("../lib/finance/budgets.ts");
      await closeBudgetMonths(env);
    });

    if (tick.infra) {
      // §P2.1 — авто-внески в цілі. У ДОБОВОМУ проході, хоч правило й місячне: місячний прохід
      // ходить лише 1-го числа, і правило «% від доходу» при нульовому минулому місяці
      // пропустило б місяць цілком. Ідемпотентність тримає `autofill_last_ym`, тож зайві
      // прогони нічого не додають.
      await step("goal_autofill", async () => {
        const { runGoalAutofill } = await import("../lib/finance/goals.ts");
        await runGoalAutofill(env);
      });
      // §SEARCH-VEC — keep the semantic index in step with the words. A small batch a night:
      // yesterday's operations plus anything whose text an enrichment has since rewritten. It
      // does nothing at all until the user switches the feature on.
      await step("search_index", async () => {
        const { semanticEnabled, indexPending } = await import("../lib/finance/search-vec.ts");
        if (!(await semanticEnabled(this.db))) return;
        await indexPending(env, 100);
      });
      // §A6 retention: a finished job row is a receipt, not history. Kept a week so a toast
      // missed over a weekend still has something to show.
      await step("memory_sweep", async () => {
        const { sweepMemory } = await import("../lib/ai/memory.ts");
        await sweepMemory(env, now);
      });
      await step("prune_jobs", async () => {
        const { pruneJobs } = await import("../lib/ai/jobs.ts");
        await pruneJobs(env);
      });
    }

    if (digest) {
      const { localParts } = await import("../lib/finance/stats.ts");
      const p = localParts(now);
      // ISO weekday: the weekly report speaks about the week that ENDED, so it belongs to Monday.
      const isMonday = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay() === 1;
      const isFirstOfMonth = p.d === 1;

      // §TAX-WATCH — poll the official sources BEFORE the feed is generated, so a change found
      // today is announced today rather than tomorrow. Best-effort by construction: `checkSource`
      // records its own failures per source and never throws, because «the tax service was briefly
      // down» must not cost the user their budget and report events.
      await step("reg_watch", async () => {
        const { readProfile, fopAvailable } = await import("../lib/finance/tax.ts");
        // Only for people who said they are ФОП — and, while §FOP-GATE holds, only the owner.
        // Fetching government pages on behalf of someone who never asked is outbound traffic
        // nobody consented to.
        if (!fopAvailable(env) || !(await readProfile(this.db)).enabled) return;
        const { checkAll } = await import("../lib/finance/tax-watch.ts");
        await checkAll(this.db, now);
      });
      /**
       * §AI-CATCHUP — one batched second look at operations the app failed to file.
       *
       * BEFORE `notifications` deliberately: the feed's «N операцій без категорії» asks the person
       * to finish work only they can finish, and asking them to do what the app was about to do
       * itself, minutes earlier, is the app wasting their attention on its own backlog. That is
       * also why it moved onto the digest pass with the feed rather than staying on the infra one:
       * the ordering has to hold at whatever hour the person chose.
       *
       * Skipped entirely when there is nothing waiting — the check is one indexed count, and an
       * account with no gaps must not pay for a model call to be told so.
       */
      await step("catchup", async () => {
        const { runCatchup, catchupPending } = await import("../lib/ai/catchup.ts");
        if (await catchupPending(env)) await runCatchup(env);
      });
      /**
       * §SUB-REVIEW — one batched verdict pass over the subscription candidates.
       *
       * DAILY rather than per-transaction, and that is a decision, not a default. The candidate
       * list is computed over 400 days behind a "≥2 charges in ≥2 months" gate, so a single new
       * operation almost never changes it; the one case where it does — the very first charge of
       * something the person just signed up for — is already answered at enrich time by
       * §AI-RECURRING, on the day they still remember signing up. A pass debounced behind each
       * transaction would therefore re-ask an unchanged question, at cost, several times a day.
       *
       * BEFORE `notifications` for the same reason `catchup` is: the feed talks about the
       * subscriptions the app has found, and it should talk about today's list, not yesterday's.
       *
       * Skipped entirely when every candidate already has a verdict, which is the steady state of
       * any account: the check is three indexed reads and no model call.
       */
      await step("subs_review", async () => {
        const { runSubsReview, subsReviewPending } = await import("../lib/ai/subs-review.ts");
        if (await subsReviewPending(env)) await runSubsReview(env);
      });

      // A report generated in THIS pass is announced in THIS pass: `notifications` runs last, so
      // the feed never says "weekly report ready" about a period that ended a day and a half ago.
      if (isMonday) {
        if (env.ANTHROPIC_API_KEY) {
          await step("insight", async () => {
            const { buildAndStoreInsight } = await import("../lib/ai/insight.ts");
            await buildAndStoreInsight(env);
          });
          await step("weekly_report", async () => {
            const { generateAndStoreReport } = await import("../lib/ai/report.ts");
            await generateAndStoreReport(env, "week"); // idempotent per period
          });
        }
        await step("tg_proactive", async () => {
          const { runWeeklyProactive } = await import("../lib/messaging/proactive.ts");
          await runWeeklyProactive(env);
        });
      }

      if (isFirstOfMonth && env.ANTHROPIC_API_KEY) {
        await step("monthly_report", async () => {
          const { generateAndStoreReport } = await import("../lib/ai/report.ts");
          await generateAndStoreReport(env, "month"); // idempotent per period
        });
        // Місячний авто-огляд: разом зі звітом оновлюємо ПОРАДУ, щоб 1-го числа Порадник говорив
        // про новий місяць, а не показував знімок, зроблений колись у середині минулого. Через
        // чергу (§A6), а не напряму: два Sonnet-виклики поспіль в одному прогоні крону — це
        // довше за будь-який розумний бюджет, а alarm рознесе їх сам.
        await step("monthly_advice", async () => {
          const { enqueueJob } = await import("../lib/ai/jobs.ts");
          // `auto` доїжджає до сповіщення (`isAuto`) і міняє його текст: людина цю генерацію не
          // запускала, тож рядок мусить назвати причину, а не рапортувати «готово».
          await enqueueJob(env, "advisor", { auto: true, reason: "monthly" });
          await this.armAlarm();
        });
      }

      await step("notifications", async () => {
        const { generateNotifications } = await import("../lib/messaging/notify.ts");
        await generateNotifications(env, now);
      });
      // AFTER the pass, never before: a tick that threw halfway must be retried by the next hour
      // rather than counted as today's digest.
      try {
        await markDigestRan(env, now);
      } catch (e) {
        failed.push(`digest_mark: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    /**
     * Anything that failed above becomes a line in the user's feed.
     *
     * Until now `failed` reached exactly one place: a `console.error` in the Worker's fan-out,
     * which the user cannot read. So a weekly report that threw was indistinguishable from a
     * weekly report that was never due — reported by the owner as "there is no report for last
     * week". A scheduled promise the product quietly stops keeping is worse than one it never
     * made.
     *
     * LAST, and outside `step()`: it reports on the others, so it must run after all of them, and
     * a failure to announce failures must not add itself to the list it is announcing.
     */
    if (failed.length) {
      try {
        const { announceCronFailures } = await import("../lib/messaging/notify.ts");
        await announceCronFailures(env, failed);
      } catch (e) {
        console.error("[cron] could not announce failures:", e instanceof Error ? e.message : e);
      }
    }

    return { ran, failed };
  }

  /**
   * Paces the ~90-day statement backfill: monobank allows one statement request per 60s.
   *
   * This is the one job that stays an alarm rather than joining the cron fan-out. It ticks
   * every minute and only for whoever is actually backfilling — as a global minute-cron it
   * would wake every user's object 1440 times a day to learn there is nothing to do.
   * The cursor lives in `app_state`, so a restart or an eviction mid-run resumes rather than
   * starting over.
   */
  /**
   * P4.2 — seed this object as an ephemeral DEMO sandbox and arm its 24h self-destruct alarm.
   *
   * Idempotent: a non-empty object is left untouched, so a returning demo cookie reuses its own
   * sandbox rather than doubling the data. The Worker addresses demo objects by the `demo:`-
   * prefixed name, which keeps them physically disjoint from real users' objects.
   */
  async seedDemo(nowSec: number, userId?: string): Promise<{ seeded: boolean; statements: number }> {
    const existing = await this.db.prepare("SELECT COUNT(*) AS n FROM transactions").first<{ n: number }>();
    if ((existing?.n ?? 0) > 0) return { seeded: false, statements: 0 };

    const { buildDemoStatements } = await import("./demo-load.ts");
    const stmts = buildDemoStatements(nowSec);
    await this.db.batch(stmts.map((s) => this.db.prepare(s.sql).bind(...s.binds)));

    const { setState } = await import("../lib/finance/repo.ts");
    const expiresAt = nowSec + 24 * 3600;
    // The marker doubles as "this is a demo object" for `alarm()` — a real user never has it.
    await setState(this.db, "demo_expires_at", String(expiresAt));
    // Remembered for the same reason `is_owner` is: the alarm runs with no request and therefore
    // no `x-mt-user` header, but the spend caps read `env.USER_ID` (`isDemoEnv` matches the
    // `demo:` prefix). An alarm that could not name itself as a demo would run the demo's own AI
    // job WITHOUT `demoClamp` or `demoAiGate` — on the platform key, with no ceiling.
    if (userId) await setState(this.db, "demo_user_id", userId);
    await this.armAlarm();
    return { seeded: true, statements: stmts.length };
  }

  /**
   * When the paced backfill may take its next step, as a unix-ms string in `app_state`.
   *
   * It has to be persisted rather than implied by the alarm time, because the alarm no longer
   * belongs to the backfill alone (§A6). An AI job firing 20s into the 60s window would
   * otherwise run `stepBackfill` early, and monobank answers a too-frequent statement request
   * with a rate limit — the visible symptom being a sync that simply stops making progress.
   */
  private static readonly BACKFILL_NEXT_KEY = "backfill_next_at_ms";

  /**
   * The object's single alarm, shared by everything that needs one.
   *
   * A Durable Object holds exactly ONE pending alarm, so the moment a second job wanted it the
   * alarm had to stop meaning "backfill tick" and start meaning "the earliest deadline I owe".
   * `alarm()` therefore does what is DUE and re-arms for the earliest of what is left; nothing
   * else in the object calls `setAlarm` directly.
   */
  private async armAlarm(): Promise<void> {
    const { getState } = await import("../lib/finance/repo.ts");
    const now = Date.now();
    const deadlines: number[] = [];

    const demoExpires = await getState(this.db, "demo_expires_at");
    if (demoExpires != null) deadlines.push(Number(demoExpires) * 1000);

    const { backfillPending } = await import("../lib/bank/backfill.ts");
    if (await backfillPending(this.db)) {
      const at = await getState(this.db, UserDO.BACKFILL_NEXT_KEY);
      // No timestamp yet means either a freshly started backfill or one that predates this
      // scheduler — both are due now, which is also what the old code did.
      deadlines.push(at == null ? now : Number(at));
    }

    // Banks that do not push have to be asked (§BANK-POLL). `null` means no such account is
    // linked, and a deadline nobody needs would wake a paid isolate forever.
    const { nextPollAt } = await import("../lib/bank/poll.ts");
    const pollAt = await nextPollAt(await this.appEnv(undefined, await this.storedOwnerFlag()));
    if (pollAt != null) deadlines.push(pollAt);

    const { hasQueuedJobs } = await import("../lib/ai/jobs.ts");
    // Not "now": a job that dies before it can record why would otherwise re-arm the alarm for
    // the next millisecond, and the object would spin. `runNextJob` gives up after MAX_ATTEMPTS,
    // so the spin is bounded either way — this just keeps the bound cheap.
    if (await hasQueuedJobs(this.db)) deadlines.push(now + 2_000);

    if (!deadlines.length) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    // `now + 1`: a deadline already in the past must still become a real alarm rather than a
    // timestamp the runtime treats as "immediately, again".
    await this.ctx.storage.setAlarm(Math.max(Math.min(...deadlines), now + 1));
  }

  override async alarm(): Promise<void> {
    const now = Date.now();
    // A demo sandbox has no mono token, so its alarm is the 24h self-destruct plus whatever AI job
    // was left behind. Distinguished by the marker `seedDemo` wrote; real users never have it.
    //
    // ⚠️ The job pass is NOT skipped here any more. It used to be, on the grounds that a demo runs
    // its jobs inline inside the request — but that makes the request the only executor, so a tab
    // closed or backgrounded mid-generation stranded the row with nobody to finish it. The alarm is
    // the object's scheduler (§A6); a demo having one claimant less is not a reason for it to be a
    // different scheduler.
    const { getState, setState } = await import("../lib/finance/repo.ts");
    const demoExpires = await getState(this.db, "demo_expires_at");
    if (demoExpires != null) {
      if (now / 1000 >= Number(demoExpires)) {
        await this.reset(); // wipe back to empty schema
        return;
      }
      try {
        // `demo:` prefix or nothing: `isDemoEnv` keys the spend caps off it, and a sandbox that
        // failed to identify itself must not be the one case that runs uncapped. Sandboxes seeded
        // before `demo_user_id` existed fall back to a placeholder that still carries the prefix —
        // the id itself is only used for R2 receipt keys, which no alarm ever writes.
        const demoUser = (await getState(this.db, "demo_user_id")) ?? "demo:unknown";
        const { runNextJob } = await import("../lib/ai/jobs.ts");
        await runNextJob(await this.appEnv(demoUser));
      } catch (e) {
        console.error("[jobs] demo alarm pass failed:", e instanceof Error ? e.message : String(e));
      }
      await this.armAlarm();
      return;
    }

    const env = await this.appEnv(undefined, await this.storedOwnerFlag());

    // 1) One queued AI generation (§A6). One per pass on purpose: two Sonnet calls back to back
    //    stretch a single alarm past any sane budget, and `armAlarm` picks the rest up anyway.
    try {
      const { runNextJob } = await import("../lib/ai/jobs.ts");
      await runNextJob(env);
    } catch (e) {
      // runNextJob records failure on the row itself; anything thrown past it is ours, and it
      // must not take the backfill down with it.
      console.error("[jobs] alarm pass failed:", e instanceof Error ? e.message : String(e));
    }

    // 2) The backfill step — ONLY if there is one AND its own 60s pacing says so. Both halves
    //    matter: without the pacing check an AI job firing 20s in would spend the statement
    //    request monobank only allows once a minute, and the sync would quietly stall.
    const { backfillPending } = await import("../lib/bank/backfill.ts");
    const dueAt = await getState(this.db, UserDO.BACKFILL_NEXT_KEY);
    if (await backfillPending(this.db) && now >= (dueAt == null ? now : Number(dueAt))) {
      const { nextStepGapMs, stepBackfill } = await import("../lib/bank/backfill.ts");
      // Asked BEFORE the step: the gap belongs to the bank whose window we are about to read, and
      // after a successful step the cursor has already moved on to the next job.
      const gap = await nextStepGapMs(env).catch(() => 60_000);
      try {
        const res = await stepBackfill(env);
        // `retry` means the bank rate-limited us, which is expected pacing rather than an error —
        // the same wait either way.
        if (res && !res.done) await setState(this.db, UserDO.BACKFILL_NEXT_KEY, String(Date.now() + gap));
      } catch {
        // Keep the chain alive: dropping the pacing on one bad step would silently abandon a
        // half-finished backfill, and nothing else would ever pick it up.
        await setState(this.db, UserDO.BACKFILL_NEXT_KEY, String(Date.now() + gap));
      }
    }

    // 3) One poll pass for a bank that does not push. After the backfill on purpose: a backfill
    //    is a user waiting on a progress bar, a poll is nobody waiting at all.
    try {
      const { pollOnce } = await import("../lib/bank/poll.ts");
      await pollOnce(env);
    } catch (e) {
      // `pollOnce` records its own failures on the connection row; anything thrown past it is
      // ours, and it must not take the re-arm below with it.
      console.error("[poll] alarm pass failed:", e instanceof Error ? e.message : String(e));
    }

    // 4) Re-arm for whatever is still owed — this is the only exit that keeps the chain alive.
    await this.armAlarm();
  }

  /**
   * This user's own monobank token and Anthropic key (PLATFORM.md §4), decrypted.
   *
   * Cached in memory for the object's lifetime: a Durable Object serves exactly one user, so
   * the values cannot change under it except through `invalidateCredentials()`, which the
   * endpoint that writes them calls. Without the cache every request would pay two AES-GCM
   * decrypts plus two queries for values that never change.
   *
   * ⚠️ The deployment-wide `MONO_TOKEN` / `ANTHROPIC_API_KEY` fallback is OWNER-ONLY (fixed
   * 2026-07-26, security review). Those secrets are the owner's personal credentials, so
   * applying them to every user was two live defects at once:
   *   - an invited user with no bank token of their own who pressed "sync accounts" would pull
   *     the OWNER'S accounts and statement into THEIR database — a cross-tenant data leak
   *     through a button in the normal UI, no attack required;
   *   - every invited user's AI ran on the owner's Anthropic key, unmetered (the spend caps in
   *     lib/demo.ts cover demo sandboxes only).
   * A non-owner with no key now simply has none: the endpoints already answer
   * "ANTHROPIC_API_KEY not set" / "MONO_TOKEN not set", which is the honest state.
   *
   * The cache is keyed on nothing, because a DO serves exactly one user and `isOwner` is a
   * property of that user — it cannot differ between two requests to the same object.
   */
  private async userCredentials(isOwner: boolean): Promise<{ MONO_TOKEN: string; ANTHROPIC_API_KEY: string; PRIVAT: string; JEV_API_KEY: string; JEV_SHARED: boolean }> {
    if (!this.credentials) {
      const master = this.env.SECRETS_MASTER_KEY;
      const [mono, anthropic, privat, jev] = await Promise.all([
        getSecret(this.db, master, "mono_token"),
        getSecret(this.db, master, "anthropic_api_key"),
        getSecret(this.db, master, "privat_credentials"),
        getSecret(this.db, master, "jev_api_key"),
      ]);
      // §JEV-SHARED (owner's decision, 2026-09-25): the ONE deployment key lent to everybody — the
      // user's own TypeSafe key first, the owner's otherwise. Jev is cheap (input-only, cents per
      // thousand judgments), unlike the Anthropic key above, which stays owner-only. A loan is
      // flagged (`JEV_SHARED`) so every judgment on it is counted for the owner to see.
      const deploymentJev = this.env.JEV_API_KEY ?? "";
      this.credentials = {
        MONO_TOKEN: mono ?? (isOwner ? this.env.MONO_TOKEN ?? "" : ""),
        ANTHROPIC_API_KEY: anthropic ?? (isOwner ? this.env.ANTHROPIC_API_KEY ?? "" : ""),
        // NO owner fallback, by rule (§BANK-CRED): a provider added after the single-user era has
        // no history to stay compatible with, so the owner stores their key like everyone else.
        PRIVAT: privat ?? "",
        JEV_API_KEY: jev ?? deploymentJev,
        JEV_SHARED: !jev && !!deploymentJev && !isOwner,
      };
    }
    return this.credentials;
  }

  /** Drops the credential cache. Called by the endpoint that stores or clears a secret. */
  invalidateCredentials(): void {
    this.credentials = null;
  }

  /** Persist "this object belongs to the owner" so context-free entry points (`alarm`) can also
   *  decide whether the deployment-wide secrets apply. Written once, from the authenticated
   *  request path only — never from anything a client controls. */
  private async rememberOwner(): Promise<void> {
    if (this.ownerFlag === true) return; // already known in this isolate
    const { getState, setState } = await import("../lib/finance/repo.ts");
    this.ownerFlag = (await getState(this.db, "is_owner")) === "1";
    if (!this.ownerFlag) {
      await setState(this.db, "is_owner", "1");
      this.ownerFlag = true;
    }
  }

  /** Cached answer to "is this the owner's object", for the entry points without a request. */
  private async storedOwnerFlag(): Promise<boolean> {
    if (this.ownerFlag != null) return this.ownerFlag;
    const { getState } = await import("../lib/finance/repo.ts");
    this.ownerFlag = (await getState(this.db, "is_owner")) === "1";
    return this.ownerFlag;
  }

  /**
   * P0.7 — pulls the old single-user D1 into this object. Owner-only; the check lives in the
   * Worker, where the directory says who the owner is.
   *
   * `this.env.DB` is still the ORIGINAL D1 binding in here — `appEnv()` only swaps it for the
   * application. That is what makes this a local copy instead of a dump-and-upload dance.
   */
  async importLegacyData(): Promise<ImportReport> {
    const { importLegacy } = await import("./import-legacy.ts");
    return importLegacy(
      this.env.DB,
      this.db,
      (fn) => this.ctx.storage.transactionSync(fn),
      (sql, ...binds) => {
        this.ctx.storage.sql.exec(sql, ...(binds as SqlStorageValue[]));
      },
    );
  }


  /**
   * The whole database as one JSON document, for the Worker-side backup routes.
   *
   * An RPC method rather than an HTTP handler inside the object: the backup lives in R2, which the
   * Worker addresses, and the restore needs `ctx.storage` (see below) — so both halves of the
   * feature belong on the outside, and only the data comes from in here.
   */
  async exportDump(): Promise<string> {
    const { buildDump } = await import("../lib/platform/backup.ts");
    return (await buildDump(this.db)).json;
  }

  /**
   * Replace this object's contents with a backup. See `do/restore.ts` for the rules.
   *
   * Same shape as `importLegacyData`: the raw `SqlStorage` and `transactionSync` are handed in
   * rather than reached for, so the destructive part is one testable function that knows nothing
   * about Durable Objects.
   */
  async restoreBackup(json: string): Promise<RestoreReport> {
    const { restoreDump } = await import("./restore.ts");
    const report = restoreDump(
      this.ctx.storage.sql,
      (fn) => this.ctx.storage.transactionSync(fn),
      json,
    );
    // Anything the object cached about the old contents is now about a database that no longer
    // exists. The credentials cache is the one that would be actively wrong — the backup does not
    // carry `user_secrets`, so after a restore the keys in memory belong to rows that are gone.
    this.credentials = null;
    return report;
  }

  /**
   * Wipes the object back to an empty schema (freshly migrated). Used by the demo lifecycle
   * (P4.2) to expire a sandbox — from the self-destruct `alarm()` and from the daily cron sweep
   * of evicted sandboxes.
   *
   * Two findings from the spike are baked in here:
   *   • the DO enforces foreign keys — `DROP TABLE categories` raised while `transactions`
   *     still referenced it — so drops run under `PRAGMA defer_foreign_keys` inside one
   *     transaction instead of requiring a topological sort of the FK graph;
   *   • `storage.deleteAll()` is NOT a usable reset here: it left the user tables in place
   *     while clearing the migration ledger, so the next run re-applied 0001 onto an
   *     existing schema ("table categories already exists").
   */
  async reset(): Promise<void> {
    const sql = this.ctx.storage.sql;
    const tables = sql
      .exec<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
      )
      .toArray();
    this.ctx.storage.transactionSync(() => {
      // Deferring FK checks to commit time lets the drops happen in any order; by then no
      // table is left to violate anything.
      sql.exec("PRAGMA defer_foreign_keys = ON");
      for (const t of tables) sql.exec(`DROP TABLE IF EXISTS "${t.name}"`);
    });
    runMigrations(sql);
  }
}
