import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import type { MemoryHorizon, MemoryList } from "../../shared/api/memory.ts";
import type { Account, Budget, Category, EventGroup, AiUsageStats, PlannedActual } from "../../shared/types.ts";
import { getLocale } from "../i18n/locale.ts";
import { currencyHeader } from "../lib/currency.ts";

// The API contract lives in `shared/api/` and is imported, not re-declared (phase 2, defect D2).
// It is RE-EXPORTED from here because 66 files already import these names from `store/api.ts`;
// pointing every one of them at `shared/` would be a large diff that proves nothing. What matters
// is that this file no longer DECLARES a response shape — the worker annotates its returns with
// the same types, so `tsc` is what notices drift now, instead of a user noticing it in production.
export type * from "../../shared/api/index.ts";
import type {
  Advice, AdviceHistoryItem, SuggestionState, AiJob, AiModelToken, AiTask, AutoBudget, BudgetChatReply,
  BudgetHistory, BudgetPlanResult, CapitalTrend, CashflowCalendar, CategoryDrill, CategorySpend, Compare,
  CredentialStatus, CurrenciesList, DomAnalytics, EventWithAgg, AiJobKind, Preset, ReportPeriodType, StructuredInsight, Fact, FactInput, FinanceHealth, Forecast,
  BankConnections, CashProjection, CategoryWhy, FxCost, FrequentTx, FundsBreakdown, SimilarTxList, GoalBody, GoalContribution, GoalProgressSeries, IncomeAnalytics, Insight,
  KnowledgeDocFull, KnowledgeList, McpStatus, McpToken, QuickAddStatus, QuickAddToken, MerchantAnalytics, MonthlyHistory, Networth,
  NotifPrefs, NotifSchedule, NotificationFeed, PlannedRow, Overview, PeriodMode, PriceDrift, ReceiptItemsAnalytics,
  AiChange, AiDetectResult, SubscriptionOverview, AcceptPriceResult, SubStack, BudgetStatusList, CategoryOverview, CategoryShape, PlanFromHabit, TxChatHistory, RuleRow, RulePreview, RuleApplyResult, RecurringCandidate, Reimbursement, ReimbursementUsage, PlanSettlement, ReportFull, ReportListItem, SafeToSpend,
  SavedFilter, SavingsGoal, SearchResults, SpendingShape, SetupStatus, SliceDrill, SparkData, SpendPatterns,
  Summary, TransferReviewRow, TranslitFix, TxDetail, TxRow, ParsedQuery, TxSplit, UpcomingSubs, AdminUser, JevSharedUsage, WeekdayAnalytics,
  AccountHistory, Habits, ChatSummary, ChatDetail, AdminFeedback, FeedbackContact, FeedbackKind,
  BackupList, RestoreResult, PushStatus, PushSendResult, RatesSnapshot,
  SpendProfile, Momentum, IncomeAllocation, SpendFloor, CommittedShare, PaydayEffect, IncomeRhythm, FxExposure,
  TaxStatus, TaxProfile as TaxProfileDto, TaxLedger, TaxBackfillResult, BusinessOverview, RegWatch,
  TaxPaymentCandidates,
} from "../../shared/api/index.ts";

export const api = createApi({
  reducerPath: "api",
  // Кожен запит несе МОВУ, якою людина зараз дивиться на застосунок.
  //
  // Доти сервер брав її лише з `app_state.locale`, а та колонка порожня в кожного, хто не
  // відкривав Налаштування, і порожнє означало «українська». Тобто демо-візитер бачив
  // англійський екран і отримував українські відповіді AI, назви категорій і тексти помилок —
  // це читалось як зламаний продукт, а не як брак перекладу. Заголовок ще й робить перемикач
  // мови МИТТЄВИМ: не треба зберігати профіль, щоб модель почала відповідати інакше.
  baseQuery: fetchBaseQuery({
    baseUrl: "/api",
    // §BASE-CUR travels with the language, and for the same reason: the stored preference is
    // empty for everyone who never opened Settings and for every demo sandbox, and empty read as
    // hryvnia — so the audience the English UI exists for saw ₴ on every screen.
    prepareHeaders: (headers) => {
      headers.set("x-mt-locale", getLocale());
      // Only when the reader actually chose one — `currencyHeader()` explains why an inherited
      // default must not be stated as a preference.
      const cur = currencyHeader();
      if (cur) headers.set("x-mt-currency", cur);
      return headers;
    },
  }),
  tagTypes: ["Tx", "Account", "Summary", "Budget", "Planned", "Setup", "Me", "Insight", "Profile", "Advice", "Event", "Category", "Goal", "Report", "Fact", "Notification", "SavedFilter", "Knowledge", "Credentials", "AdminUsers", "Frequent", "Job", "Telegram", "Chat", "Feedback", "Backup", "Push", "Rule", "Mcp", "QuickAdd", "Tax", "RegWatch", "Search", "Memory"],
  endpoints: (b) => ({
    // `user` присутній лише коли `authenticated` — сесія тепер несе userId, і саме він
    // визначає, ЧИЯ база відкриється (PLATFORM.md §2).
    getMe: b.query<
      {
        authenticated: boolean;
        demo?: boolean; // ephemeral demo sandbox (P4.2) — drives the demo banner (P4.4)
        demo_expires_at?: number | null; // unix; banner countdown
        user?: { id: string; email: string | null; name: string | null; picture: string | null; is_owner: boolean };
      },
      void
    >({ query: () => "/me", providesTags: ["Me"] }),
    // (`login` removed 2026-07-26 — sign-in is Google-only and `POST /api/login` no longer
    //  exists on the server, so the mutation could only ever 404.)
    // Erasure: wipes this user's Durable Object and directory row, then drops the cookie.
    // Nothing to invalidate afterwards — the client navigates away to the logged-out shell.
    eraseMyData: b.mutation<{ ok: boolean }, void>({
      query: () => ({ url: "/account/delete", method: "POST", body: { confirm: "DELETE" } }),
    }),
    // Сесія stateless, тож `logout` чистить кукі лише в ЦЬОМУ браузері. Проти вкраденої
    // копії це нічого не дає — для того є `logout-all`, який інкрементує token_version.
    logoutAll: b.mutation<{ ok: boolean }, void>({
      query: () => ({ url: "/account/logout-all", method: "POST" }),
    }),
    logout: b.mutation<unknown, void>({
      query: () => ({ url: "/logout", method: "POST" }),
      invalidatesTags: ["Me"],
    }),
    getSummary: b.query<Summary, void>({ query: () => "/summary", providesTags: ["Summary"] }),
    getAccounts: b.query<Account[], void>({ query: () => "/accounts", providesTags: ["Account"] }),
    getArchivedAccounts: b.query<Account[], void>({ query: () => "/accounts/archived", providesTags: ["Account"] }),
    getFunds: b.query<FundsBreakdown, void>({ query: () => "/accounts/funds", providesTags: ["Account", "Summary"] }),
    getAccountsHistory: b.query<AccountHistory, void>({ query: () => "/accounts/history", providesTags: ["Account"] }),
    setAccountActive: b.mutation<unknown, { id: string; active: boolean }>({
      query: ({ id, active }) => ({ url: `/accounts/${id}/active`, method: "PATCH", body: { active } }),
      invalidatesTags: ["Account", "Summary"],
    }),
    deleteAccount: b.mutation<unknown, string>({
      query: (id) => ({ url: `/accounts/${id}`, method: "DELETE" }),
      invalidatesTags: ["Account", "Summary"],
    }),
    addManualAccount: b.mutation<{ ok: boolean; id: string }, { type: string; title: string; currency_code: number; balance: number; role?: "liquid" | "investment"; credit_limit?: number; ai_note?: string }>({
      query: (body) => ({ url: "/accounts/manual", method: "POST", body }),
      invalidatesTags: ["Account", "Summary"],
    }),
    editManualAccount: b.mutation<unknown, { id: string; balance?: number; title?: string }>({
      query: ({ id, ...body }) => ({ url: `/accounts/manual/${id}`, method: "PATCH", body }),
      invalidatesTags: ["Account", "Summary"],
    }),
    setAccountTitle: b.mutation<unknown, { id: string; title: string }>({
      query: ({ id, title }) => ({ url: `/accounts/${id}/title`, method: "PATCH", body: { title } }),
      invalidatesTags: ["Account"],
    }),
    // §R3: роль рахунку (ліквідний/інвестиційний) + опис для AI.
    setAccountMeta: b.mutation<unknown, { id: string; role?: "liquid" | "investment"; ai_note?: string; statement_day?: number | null; payment_day?: number | null; min_payment?: number | null }>({
      query: ({ id, ...body }) => ({ url: `/accounts/${id}/meta`, method: "PATCH", body }),
      invalidatesTags: ["Account", "Summary"],
    }),
    // The rate table AND the base the server actually answered in (§BASE-CUR). `Layout` keeps
    // this subscribed so the sign the whole app prints follows the server's answer rather than
    // the client's request — a base with no rate falls back to hryvnia there.
    getRates: b.query<RatesSnapshot, void>({
      query: () => "/rates", providesTags: ["Summary"],
    }),
    getBaseCurrency: b.query<{ currency: number; stored: number | null; options: number[] }, void>({
      query: () => "/settings/base-currency", providesTags: ["Setup"],
    }),
    setBaseCurrency: b.mutation<{ ok: boolean; currency: number }, { currency: number | null }>({
      query: (body) => ({ url: "/settings/base-currency", method: "PUT", body }),
      invalidatesTags: ["Setup"],
    }),
    // Categorisation RULES — the deterministic layer (`categorize()` step 4). Writable from the
    // UI since 2026-08-12; before that the table could only be changed in the database by hand.
    getRules: b.query<RuleRow[], void>({ query: () => "/rules", providesTags: ["Rule"] }),
    // A lazy QUERY, not a mutation: it changes nothing, and phrasing it as a mutation would put a
    // read into the invalidation graph for no reason.
    previewRule: b.query<RulePreview, { match_type: string; pattern: string }>({
      query: (body) => ({ url: "/rules/preview", method: "POST", body }),
    }),
    createRule: b.mutation<{ ok: boolean; id: number }, { match_type: string; pattern: string; category_id: number; priority?: number }>({
      query: (body) => ({ url: "/rules", method: "POST", body }),
      invalidatesTags: ["Rule"],
    }),
    deleteRule: b.mutation<{ ok: boolean }, number>({
      query: (id) => ({ url: `/rules/${id}`, method: "DELETE" }),
      invalidatesTags: ["Rule"],
    }),
    // Invalidates `Tx` too: it files previously uncategorised operations, so every screen that
    // counts by category is now stale.
    applyRule: b.mutation<RuleApplyResult, number>({
      query: (id) => ({ url: `/rules/${id}/apply`, method: "POST" }),
      invalidatesTags: ["Rule", "Tx", "Summary"],
    }),
    // §TX-CHAT — what has already been said about this operation. `Tx`-tagged so applying a
    // category from the chat refreshes both the transaction and its history in one go.
    getTxChat: b.query<TxChatHistory, string>({
      query: (id) => `/transactions/${id}/chat`, providesTags: ["Tx"],
    }),
    // §AI-AUDIT — what the model changed on this operation, and undoing it.
    // The wide view: what the model changed lately, across every operation.
    getAiChanges: b.query<AiChange[], number | void>({
      query: (limit) => `/ai-changes?limit=${limit ?? 50}`, providesTags: ["Tx"],
    }),
    // §CATEGORY-PAGE — the deterministic half of the permalink (level, trend, envelope, split).
    // Separate from `getCategoryDrill`, which the Stats tab uses for subs/merchants/operations:
    // one shape per screen, so the tab keeps paying only for what it renders.
    getCategoryOverview: b.query<CategoryOverview, { id: number; from: number; to: number }>({
      query: ({ id, from, to }) => `/categories/${id}/overview?from=${from}&to=${to}`,
      providesTags: ["Category", "Tx", "Budget"],
    }),
    // §CAT-SHAPE: the three SHAPE findings, as a second call. Separate from the overview because
    // they fail independently — the overview IS the page, while each of these legitimately
    // refuses to exist on a category with too few charges, and a page must still render.
    getCategoryShape: b.query<CategoryShape, { id: number; from: number; to: number }>({
      query: ({ id, from, to }) => `/categories/${id}/shape?from=${from}&to=${to}`,
      providesTags: ["Category", "Tx"],
    }),
    // §SUB-PAGE: one subscription with its analytics. Tagged `Planned` + `Tx` — a charge arriving
    // or a plan being edited both change every figure on that page.
    // §SHAPE: cheque sizes + what falls outside every envelope + what has no category at all.
    getSpendingShape: b.query<SpendingShape, { from: number; to: number; currency?: number | null }>({
      query: ({ from, to, currency }) =>
        `/analytics/spending-shape?from=${from}&to=${to}${currency ? `&currency=${currency}` : ""}`,
      providesTags: ["Tx", "Budget", "Category"],
    }),
    getSubscriptionOverview: b.query<SubscriptionOverview, number>({
      query: (id) => `/planned/${id}/overview`,
      providesTags: ["Planned", "Tx"],
    }),
    getTxAiChanges: b.query<AiChange[], string>({
      query: (id) => `/transactions/${id}/ai-changes`, providesTags: ["Tx"],
    }),
    revertAiChange: b.mutation<{ ok: boolean }, number>({
      query: (id) => ({ url: `/ai-changes/${id}/revert`, method: "POST" }),
      // `Tx` and `Summary`: an undone category moves money between categories everywhere.
      invalidatesTags: ["Tx", "Summary"],
    }),
    getCategories: b.query<Category[], void>({ query: () => "/categories", providesTags: ["Category"] }),
    createCategory: b.mutation<{ ok: boolean; id: number }, { name: string; color?: string; icon?: string; parent_id?: number | null; is_income?: boolean; importance?: string | null }>({
      query: (body) => ({ url: "/categories", method: "POST", body }),
      invalidatesTags: ["Category"],
    }),
    updateCategory: b.mutation<{ ok: boolean }, { id: number; name?: string; color?: string; icon?: string; parent_id?: number | null; importance?: string | null }>({
      query: ({ id, ...body }) => ({ url: `/categories/${id}`, method: "PATCH", body }),
      invalidatesTags: ["Category", "Tx"],
    }),
    getCategoryUsage: b.query<{ transactions: number; tags: number; subcategories: number }, number>({
      query: (id) => `/categories/${id}/usage`,
    }),
    deleteCategory: b.mutation<unknown, { id: number; reassign?: number | null }>({
      query: ({ id, reassign }) => ({ url: `/categories/${id}?reassign=${reassign ?? "none"}`, method: "DELETE" }),
      invalidatesTags: ["Category", "Tx", "Summary"],
    }),
    getEvents: b.query<EventWithAgg[], void>({ query: () => "/events", providesTags: ["Event"] }),
    setEventBudget: b.mutation<{ ok: boolean }, { id: number; budget: number | null }>({
      query: ({ id, budget }) => ({ url: `/events/${id}`, method: "PATCH", body: { budget } }),
      invalidatesTags: ["Event"],
    }),
    // §EVENT-GOAL: `null` unlinks. Invalidates `Goal` too — the goal's own screens gain a mention.
    setEventGoal: b.mutation<{ ok: boolean }, { id: number; goal_id: number | null }>({
      query: ({ id, goal_id }) => ({ url: `/events/${id}`, method: "PATCH", body: { goal_id } }),
      invalidatesTags: ["Event", "Goal"],
    }),
    getEvent: b.query<{
      event: EventGroup; transactions: TxRow[]; spent: number; income: number;
      // Plan line items (P2.3) — amounts in ₴ minor units.
      planned: { id: number; label: string; amount: number; category_id: number | null; category_name: string | null }[];
      planned_total: number;
    }, number>({
      query: (id) => `/events/${id}`,
      providesTags: (_r, _e, id) => [{ type: "Event", id }],
    }),
    addEventPlanned: b.mutation<{ ok: boolean; id: number }, { id: number; label: string; amount: number; category_id?: number | null }>({
      query: ({ id, ...body }) => ({ url: `/events/${id}/planned`, method: "POST", body }),
      invalidatesTags: (_r, _e, arg) => [{ type: "Event", id: arg.id }],
    }),
    deleteEventPlanned: b.mutation<{ ok: boolean }, { id: number; pid: number }>({
      query: ({ id, pid }) => ({ url: `/events/${id}/planned/${pid}`, method: "DELETE" }),
      invalidatesTags: (_r, _e, arg) => [{ type: "Event", id: arg.id }],
    }),
    createEvent: b.mutation<{ ok: boolean; id: number }, { name: string; kind?: string; color?: string; icon?: string; note?: string }>({
      query: (body) => ({ url: "/events", method: "POST", body }),
      invalidatesTags: ["Event"],
    }),
    deleteEvent: b.mutation<unknown, number>({
      query: (id) => ({ url: `/events/${id}`, method: "DELETE" }),
      invalidatesTags: ["Event", "Tx"],
    }),
    // §BUDGET-FORECAST — the canon (`lib/finance/budgets.ts`), not a client-side derivation.
    // `EnvelopeGrid` used to combine /budgets with /analytics/by-category and compute
    // spent-vs-limit itself — a third definition of a number the server already owns.
    getBudgetStatus: b.query<BudgetStatusList, void>({
      query: () => "/budgets/status", providesTags: ["Budget", "Tx"],
    }),
    // §BUDGET-MEMORY — closed months, not the live envelope. Tagged `Budget` too: editing a limit
    // does not rewrite history, but the card reads the current envelopes' names alongside it.
    getBudgetHistory: b.query<BudgetHistory, number | void>({
      query: (months) => `/budgets/history${months ? `?months=${months}` : ""}`,
      providesTags: ["Budget", "Tx"],
    }),
    getBudgets: b.query<Budget[], void>({ query: () => "/budgets", providesTags: ["Budget"] }),
    getPlanned: b.query<PlannedRow[], void>({ query: () => "/planned", providesTags: ["Planned"] }),
    // §Хвіст C: глобальний лічильник витрат AI (сьогодні/місяць/за весь час).
    getAiUsage: b.query<AiUsageStats, void>({ query: () => "/ai-usage", providesTags: ["Tx"] }),
    // §PLATFORM P0.4 — свої ключі (mono / Anthropic). Значення НІКОЛИ не приходить назад,
    // лише статус: сервер не має способу віддати секрет клієнту, і це навмисно.
    // BANKS.md §5 step 4 — which bank credentials are linked and how they are doing. Tagged with
    // Setup so a sync or a key change refreshes it.
    getConnections: b.query<BankConnections, void>({
      query: () => "/setup/connections",
      providesTags: ["Setup"],
    }),
    getCredentials: b.query<{ secrets: CredentialStatus[] }, void>({
      query: () => "/credentials",
      providesTags: ["Credentials"],
    }),
    putCredential: b.mutation<{ ok: true; verified: boolean; detail: string | null }, { name: string; value: string }>({
      query: ({ name, value }) => ({ url: `/credentials/${name}`, method: "PUT", body: { value } }),
      invalidatesTags: ["Credentials", "Setup"],
    }),
    deleteCredential: b.mutation<{ ok: true }, string>({
      query: (name) => ({ url: `/credentials/${name}`, method: "DELETE" }),
      invalidatesTags: ["Credentials", "Setup"],
    }),
    // §PLATFORM P1.2 — CSV-імпорт. Два кроки навмисно: preview нічого не пише.
    csvPreview: b.mutation<{
      delimiter: string; headers: string[]; sample: string[][]; total_rows: number;
      mapping: { date?: number; amount?: number; description?: number; comment?: number | null; mcc?: number | null };
      complete: boolean; parsed?: number; duplicates?: number; preamble_rows?: number;
      skipped?: { line: number; reason: string }[]; skipped_total?: number;
      preview?: { time: number; amount: number; description: string | null }[];
    }, { text: string; account_id?: string; mapping?: Record<string, number | null | undefined> }>({
      query: (body) => ({ url: "/import/csv/preview", method: "POST", body }),
    }),
    csvCommit: b.mutation<{ ok: true; inserted: number; duplicates: number; skipped: number },
      { text: string; account_id: string; mapping?: Record<string, number | null | undefined> }>({
      query: (body) => ({ url: "/import/csv/commit", method: "POST", body }),
      invalidatesTags: ["Tx", "Summary", "Account", "Setup"],
    }),
    // §Хвіст: факт vs план по підписках.
    getPlannedActuals: b.query<PlannedActual[], void>({ query: () => "/planned/actuals", providesTags: ["Planned", "Tx"] }),
    // §Аналітика 2.0 — AI-репорти.
    getReports: b.query<ReportListItem[], { type?: ReportPeriodType } | void>({
      query: (arg) => `/reports${arg && arg.type ? `?type=${arg.type}` : ""}`,
      providesTags: ["Report"],
    }),
    getReport: b.query<ReportFull, number>({
      query: (id) => `/reports/${id}`,
      providesTags: (_r, _e, id) => [{ type: "Report", id }],
    }),
    // `custom` carries explicit unix bounds; `week`/`month` carry a scope instead.
    generateReport: b.mutation<
      { ok: boolean; id: number; created: boolean },
      { type: ReportPeriodType; force?: boolean; scope?: "current" | "last"; from?: number; to?: number }
    >({
      query: (body) => ({ url: "/reports/generate", method: "POST", body }),
      invalidatesTags: ["Report"],
    }),
    deleteReport: b.mutation<{ ok: boolean }, number>({
      query: (id) => ({ url: `/reports/${id}`, method: "DELETE" }),
      invalidatesTags: ["Report"],
    }),
    getTransaction: b.query<TxDetail, string>({
      query: (id) => `/transactions/${id}`,
      providesTags: (_r, _e, id) => [{ type: "Tx", id }],
    }),
    getTransactions: b.query<TxRow[], { limit?: number; category?: number; catparent?: number; type?: string; account?: string; q?: string; smart?: boolean; from?: number; to?: number; amin?: number; amax?: number }>({
      query: (p) => {
        const s = new URLSearchParams();
        if (p.limit) s.set("limit", String(p.limit));
        if (p.category) s.set("category", String(p.category));
        if (p.catparent) s.set("catparent", String(p.catparent));
        if (p.type) s.set("type", p.type);
        if (p.account) s.set("account", p.account);
        if (p.q) s.set("q", p.q);
        if (p.q && p.smart) s.set("smart", "1");   // §QUERY-PARSE
        if (p.from) s.set("from", String(p.from));
        if (p.to) s.set("to", String(p.to));
        if (p.amin != null) s.set("amin", String(p.amin));
        if (p.amax != null) s.set("amax", String(p.amax));
        return `/transactions?${s.toString()}`;
      },
      providesTags: ["Tx"],
    }),
    // §QUERY-PARSE — what the search box understood, for the chips. Pure reading, no cache tag.
    parseQuery: b.query<ParsedQuery, string>({ query: (q) => `/transactions/parse?q=${encodeURIComponent(q)}` }),
    getByCategory: b.query<CategorySpend[], { from: number; to: number }>({
      query: ({ from, to }) => `/analytics/by-category?from=${from}&to=${to}`,
    }),
    // "Tax": the figure subtracts the ФОП reserve, so switching the module or marking a tax paid must refetch it.
    getSafeToSpend: b.query<SafeToSpend, void>({ query: () => "/analytics/safe-to-spend", providesTags: ["Tx", "Summary", "Budget", "Tax"] }),
    getCapitalTrend: b.query<CapitalTrend, number | void>({ query: (months) => `/analytics/capital-trend?months=${months ?? 6}`, providesTags: ["Tx", "Summary"] }),
    // currency undefined → зведено в ₴; preset → сервер рахує межі за period_mode.
    getMerchant: b.query<MerchantAnalytics, string>({
      query: (name) => `/analytics/merchant?name=${encodeURIComponent(name)}`,
      providesTags: ["Summary"],
    }),
    getOverview: b.query<Overview, { preset?: Preset; from?: number; to?: number; bucket?: string; currency?: number | null }>({
      query: ({ preset, from, to, bucket, currency }) => {
        const p = new URLSearchParams();
        if (preset) p.set("preset", preset);
        if (from != null) p.set("from", String(from));
        if (to != null) p.set("to", String(to));
        if (bucket) p.set("bucket", bucket);
        if (currency) p.set("currency", String(currency));
        return `/analytics/overview?${p.toString()}`;
      },
      providesTags: ["Tx"],
    }),
    getPeriodMode: b.query<{ mode: PeriodMode }, void>({ query: () => "/settings/period-mode", providesTags: ["Setup"] }),
    setPeriodMode: b.mutation<{ ok: boolean; mode: PeriodMode }, PeriodMode>({
      query: (mode) => ({ url: "/settings/period-mode", method: "PUT", body: { mode } }),
      invalidatesTags: ["Setup", "Tx"],
    }),
    getAiModels: b.query<{ models: Record<AiTask, AiModelToken> }, void>({ query: () => "/settings/ai-models", providesTags: ["Setup"] }),
    setAiModel: b.mutation<{ ok: boolean; task: AiTask; model: AiModelToken }, { task: AiTask; model: AiModelToken }>({
      query: (body) => ({ url: "/settings/ai-models", method: "PUT", body }),
      invalidatesTags: ["Setup"],
    }),
    getCurrencies: b.query<CurrenciesList, void>({ query: () => "/analytics/currencies" }),
    getForecast: b.query<Forecast, void>({ query: () => "/analytics/forecast", providesTags: ["Tx"] }),
    getIncomeAnalytics: b.query<IncomeAnalytics, { preset?: string; from?: number; to?: number; currency?: number | null }>({
      // §MONTH-VIEW: explicit bounds win over the preset, the same shape `getWeekday` uses.
      query: ({ preset, from, to, currency }) =>
        `/analytics/income?${from != null && to != null ? `from=${from}&to=${to}` : `preset=${preset ?? "month"}`}`
        + `${currency ? `&currency=${currency}` : ""}`,
      providesTags: ["Tx"],
    }),
    getUpcomingSubs: b.query<UpcomingSubs, number | void>({ query: (days) => `/planned/upcoming?days=${days ?? 30}`, providesTags: ["Tx", "Planned"] }),
    getReceiptItems: b.query<ReceiptItemsAnalytics, { from: number; to: number; limit?: number }>({
      query: ({ from, to, limit }) => `/analytics/receipt-items?from=${from}&to=${to}${limit ? `&limit=${limit}` : ""}`,
      providesTags: ["Tx"],
    }),
    getPatterns: b.query<SpendPatterns, void>({ query: () => "/analytics/patterns", providesTags: ["Tx"] }),
    getPriceDrift: b.query<PriceDrift, void>({ query: () => "/analytics/price-drift", providesTags: ["Tx"] }),
    // §FX-COST — the conversion markup. Its own window (180 d) rather than the page period: a
    // markup is a property of a card, and a month of it is too little to read.
    getFxCost: b.query<FxCost, void>({ query: () => "/analytics/fx-cost", providesTags: ["Tx"] }),
    // §CASH-PROJ. Tagged `Planned` as well as `Tx`: the schedule is half of what it answers, so
    // adding a subscription must redraw the forecast — otherwise the chart keeps a projection
    // that predates the plan the user just created, which is exactly when they go and look.
    getCashProjection: b.query<CashProjection, { to: number; until: number; currency?: number | null }>({
      query: ({ to, until, currency }) =>
        `/analytics/cash-projection?to=${to}&until=${until}${currency ? `&currency=${currency}` : ""}`,
      providesTags: ["Tx", "Planned"],
    }),
    /**
     * `/insights/*` — derived readings of a period (§SPEND-PROFILE, §MOMENTUM, §INCOME-SPLIT,
     * §FLOOR). A separate prefix from `/analytics/*` because a separate file owns it on the server
     * (C7/C3); the numbers all come from the same canon.
     */
    getSpendProfile: b.query<SpendProfile, { from: number; to: number }>({
      query: ({ from, to }) => `/insights/spend-profile?from=${from}&to=${to}`,
      providesTags: ["Tx"],
    }),
    // No window: the question is about a run of complete MONTHS, so a caller-chosen range could
    // not contain one.
    getMomentum: b.query<Momentum, void>({
      query: () => "/insights/momentum",
      providesTags: ["Tx"],
    }),
    getIncomeSplit: b.query<IncomeAllocation, { from: number; to: number }>({
      query: ({ from, to }) => `/insights/income-split?from=${from}&to=${to}`,
      providesTags: ["Tx"],
    }),
    // Tagged with what it READS, not with "Advice": the floor stands on account balances and on
    // the canonical levels, so a new transaction or a balance sync must invalidate it. §HEALTH was
    // stale for exactly this reason — tagged with something that was not its input.
    getSpendFloor: b.query<SpendFloor, void>({
      query: () => "/insights/floor",
      providesTags: ["Tx", "Account"],
    }),
    getPaydayEffect: b.query<PaydayEffect, void>({ query: () => "/insights/payday", providesTags: ["Tx"] }),
    getIncomeRhythm: b.query<IncomeRhythm, void>({ query: () => "/insights/income-rhythm", providesTags: ["Tx"] }),
    getFxExposure: b.query<FxExposure, void>({ query: () => "/insights/fx-exposure", providesTags: ["Tx", "Account"] }),
    // §COMMITTED: reads levels and income only — no balances — so `Tx` alone invalidates it.
    getCommitted: b.query<CommittedShare, void>({
      query: () => "/insights/committed",
      providesTags: ["Tx"],
    }),
    getCompare: b.query<Compare, { from: number; to: number; currency?: number | null; bfrom?: number; bto?: number }>({
      query: ({ from, to, currency, bfrom, bto }) =>
        `/analytics/compare?from=${from}&to=${to}${currency ? `&currency=${currency}` : ""}` +
        (bfrom != null && bto != null ? `&bfrom=${bfrom}&bto=${bto}` : ``),
      providesTags: ["Tx"],
    }),
    getCategoryDrill: b.query<CategoryDrill, { category: number; from: number; to: number; currency?: number | null }>({
      query: ({ category, from, to, currency }) => `/analytics/category?category=${category}&from=${from}&to=${to}${currency ? `&currency=${currency}` : ""}`,
      providesTags: ["Tx"],
    }),
    getSliceDrill: b.query<SliceDrill, { dim: "merchant" | "account" | "event" | "weekday" | "day" | "dom" | "importance" | "all"; value?: string; type?: "expense" | "income"; from: number; to: number; currency?: number | null; limit?: number }>({
      query: ({ dim, value, type, from, to, currency, limit }) => {
        const p = new URLSearchParams({ dim, from: String(from), to: String(to) });
        if (value != null) p.set("value", value);
        if (type) p.set("type", type);
        if (currency) p.set("currency", String(currency));
        if (limit) p.set("limit", String(limit));
        return `/analytics/slice?${p.toString()}`;
      },
      providesTags: ["Tx"],
    }),
    // ─── ФОП (docs/TAX.md) ────────────────────────────────────────────────────────────────────
    // ⚠️ Every amount these return is HRYVNIA (§TAX-UAH), not the reader's base — the components
    // print an explicit ₴ and never `baseSign()`. The state levies in hryvnia; a tax figure in
    // the display base would be a number that appears on no document.
    getTaxStatus: b.query<TaxStatus, void>({ query: () => "/tax/status", providesTags: ["Tax"] }),
    getTaxBusiness: b.query<BusinessOverview, number | void>({
      query: (quarters) => `/tax/business${quarters ? `?quarters=${quarters}` : ""}`,
      providesTags: ["Tax"],
    }),
    updateTaxProfile: b.mutation<TaxProfileDto, Partial<TaxProfileDto>>({
      query: (body) => ({ url: "/tax/profile", method: "PUT", body }),
      // The profile decides what is owed, so the whole page is stale the moment it changes.
      invalidatesTags: ["Tax"],
    }),
    /**
     * §TAX-DUE — the operations that could be the payment of one obligation.
     *
     * Fetched on demand (`lazy`), not with the page: the list is only ever looked at when somebody
     * presses «paid», and every quarter on screen would otherwise cost a query nobody reads.
     */
    getTaxPaymentCandidates: b.query<TaxPaymentCandidates, number>({
      query: (id) => `/tax/obligations/${id}/candidates`,
      providesTags: ["Tax"],
    }),
    markTaxPaid: b.mutation<TaxStatus, { id: number; tx_id?: string | null }>({
      query: ({ id, ...body }) => ({ url: `/tax/obligations/${id}/paid`, method: "POST", body }),
      invalidatesTags: ["Tax"],
    }),
    setTxBusiness: b.mutation<{ ok: boolean }, { id: string; business: 0 | 1 | null }>({
      query: ({ id, business }) => ({ url: `/tax/transactions/${id}/business`, method: "POST", body: { business } }),
      // Both: the operation's own screen shows the flag, and the tax figures move with it.
      invalidatesTags: ["Tax", "Tx"],
    }),
    setAccountBusiness: b.mutation<{ ok: boolean }, { id: string; business: 0 | 1 }>({
      query: ({ id, business }) => ({ url: `/tax/accounts/${id}/business`, method: "POST", body: { business } }),
      // "Tx" as well: §TAX-BASE says an operation with no answer of its own INHERITS the account's,
      // so this one switch changes what every such row is — including the toggle printed on each
      // operation's own screen. Without it that toggle keeps showing «за рахунком: ні» over a
      // business account until something else happens to refetch.
      invalidatesTags: ["Tax", "Account", "Tx"],
    }),
    backfillTaxRates: b.mutation<TaxBackfillResult, void>({
      query: () => ({ url: "/tax/backfill-rates", method: "POST" }),
      invalidatesTags: ["Tax"],
    }),
    getTaxLedger: b.query<TaxLedger, { from?: number; to?: number } | void>({
      query: (a) => `/tax/ledger${a?.from ? `?from=${a.from}&to=${a.to ?? ""}` : ""}`,
      providesTags: ["Tax"],
    }),
    // §TAX-WATCH — sources and the user's own requisites. A separate tag from `Tax`: checking a
    // source changes nothing about what is owed, and re-fetching the whole tax page for it would
    // make the «check now» button look like it recomputed the money.
    getRegWatch: b.query<RegWatch, void>({ query: () => "/tax/watch", providesTags: ["RegWatch"] }),
    checkRegSources: b.mutation<{ results: { id: number; label: string; url: string; changed: boolean; suppressed: boolean; error: string | null }[] }, void>({
      query: () => ({ url: "/tax/watch/check", method: "POST" }),
      invalidatesTags: ["RegWatch"],
    }),
    addRegSource: b.mutation<RegWatch, { url: string; label?: string; topic?: string; region?: string }>({
      query: (body) => ({ url: "/tax/watch/sources", method: "POST", body }),
      invalidatesTags: ["RegWatch"],
    }),
    unmuteRegSource: b.mutation<{ ok: boolean }, number>({
      query: (id) => ({ url: `/tax/watch/sources/${id}/unmute`, method: "POST" }),
      invalidatesTags: ["RegWatch"],
    }),
    removeRegSource: b.mutation<{ ok: boolean }, number>({
      query: (id) => ({ url: `/tax/watch/sources/${id}`, method: "DELETE" }),
      invalidatesTags: ["RegWatch"],
    }),
    saveRequisite: b.mutation<RegWatch, { kind: string; iban?: string | null; recipient?: string | null; edrpou?: string | null; purpose?: string | null; source_id?: number | null; verified?: boolean }>({
      query: (body) => ({ url: "/tax/watch/requisites", method: "PUT", body }),
      invalidatesTags: ["RegWatch"],
    }),

    // §SEARCH-VEC — semantic search over operations (docs/PERIMETER.md).
    getSearchSettings: b.query<{ enabled: boolean; remaining: number }, void>({
      query: () => "/settings/search", providesTags: ["Search"],
    }),
    setSearchEnabled: b.mutation<{ enabled: boolean }, boolean>({
      query: (enabled) => ({ url: "/settings/search", method: "PUT", body: { enabled } }),
      invalidatesTags: ["Search"],
    }),
    indexSearchBatch: b.mutation<{ indexed: number; remaining: number }, void>({
      query: () => ({ url: "/settings/search/index", method: "POST" }),
      invalidatesTags: ["Search"],
    }),

    getGoals: b.query<SavingsGoal[], void>({ query: () => "/goals", providesTags: ["Goal"] }),
    createGoal: b.mutation<{ ok: boolean; id: number }, GoalBody>({
      query: (body) => ({ url: "/goals", method: "POST", body }),
      invalidatesTags: ["Goal"],
    }),
    updateGoal: b.mutation<{ ok: boolean }, { id: number } & Partial<GoalBody>>({
      query: ({ id, ...body }) => ({ url: `/goals/${id}`, method: "PATCH", body }),
      invalidatesTags: ["Goal"],
    }),
    deleteGoal: b.mutation<unknown, number>({
      query: (id) => ({ url: `/goals/${id}`, method: "DELETE" }),
      invalidatesTags: ["Goal"],
    }),
    addTransaction: b.mutation<{ ok: boolean; id: string }, Record<string, unknown>>({
      query: (body) => ({ url: "/transactions", method: "POST", body }),
      // "Account": a hand entry on a manual account moves its balance (§CASH-BAL).
      invalidatesTags: ["Tx", "Summary", "Frequent", "Account"],
    }),
    deleteTransaction: b.mutation<{ ok: boolean }, string>({
      query: (id) => ({ url: `/transactions/${id}`, method: "DELETE" }),
      invalidatesTags: ["Tx", "Summary", "Frequent", "Account", "Event"],
    }),
    // §CASH-BAL: correct a hand-entered amount (positive minor units; the direction stays).
    setTransactionAmount: b.mutation<{ ok: boolean }, { id: string; amount: number; pair_amount?: number }>({
      query: ({ id, ...body }) => ({ url: `/transactions/${id}/amount`, method: "PUT", body }),
      invalidatesTags: ["Tx", "Summary", "Frequent", "Account", "Event"],
    }),
    // Paired transfer between own accounts (shared `transfer_pair_id`) — see the route comment.
    addTransfer: b.mutation<
      { ok: boolean; pair_id: string; ids: string[] },
      { from_account_id: string; to_account_id: string; amount: number; to_amount?: number; time?: number; user_note?: string }
    >({
      query: (body) => ({ url: "/transactions/transfer", method: "POST", body }),
      invalidatesTags: ["Tx", "Summary", "Account"],
    }),
    getFrequentTx: b.query<FrequentTx[], void>({
      query: () => "/transactions/frequent",
      providesTags: ["Frequent"],
    }),
    editTransaction: b.mutation<unknown, { id: string; body: Record<string, unknown> }>({
      query: ({ id, body }) => ({ url: `/transactions/${id}`, method: "PATCH", body }),
      invalidatesTags: (_r, _e, { id }) => ["Tx", { type: "Tx", id }, "Summary", "Event"],
    }),
    // "Which other operations look like this one" — read-only; the applying goes through
    // `bulkEditTransactions` with the ids that were actually ticked.
    getSimilar: b.query<SimilarTxList, string>({
      query: (id) => `/transactions/${id}/similar`,
      providesTags: (_r, _e, id) => ["Tx", { type: "Tx", id }],
    }),
    // Why the deterministic chain would file this operation where it does — see `WhyCategory`.
    getWhy: b.query<CategoryWhy, string>({
      query: (id) => `/transactions/${id}/why`,
      providesTags: (_r, _e, id) => ["Tx", { type: "Tx", id }],
    }),
    bulkEditTransactions: b.mutation<{ ok: boolean; updated: number }, { ids: string[]; event_id?: number | null; category_id?: number | null; is_transfer?: boolean; importance?: string | null; tag_ids?: number[] }>({
      query: (body) => ({ url: "/transactions/bulk", method: "POST", body }),
      invalidatesTags: ["Tx", "Summary", "Event"],
    }),
    // §GOAL-CHART: one series for both goal kinds, resolved server-side.
    getGoalProgress: b.query<GoalProgressSeries, number>({
      query: (id) => `/goals/${id}/progress`,
      providesTags: ["Goal"],
    }),
    setBudget: b.mutation<unknown, { category_id: number; period: string; amount: number; rollover?: boolean }>({
      query: (body) => ({ url: "/budgets", method: "PUT", body }),
      invalidatesTags: ["Budget"],
    }),
    // §BUDGET-ZERO: removing an envelope is its own call, because `amount: 0` now means
    // «сюди я не витрачаю» — a plan — rather than «конверта немає».
    removeBudget: b.mutation<unknown, { category_id: number; period: string }>({
      query: ({ category_id, period }) => ({ url: `/budgets/${category_id}?period=${period}`, method: "DELETE" }),
      invalidatesTags: ["Budget"],
    }),
    budgetChat: b.mutation<BudgetChatReply, { messages: { role: "user" | "assistant"; content: string }[] }>({
      query: (body) => ({ url: "/budgets/chat", method: "POST", body }),
    }),
    proposeBudgets: b.mutation<BudgetPlanResult, void>({
      query: () => ({ url: "/budgets/propose", method: "POST" }),
    }),
    // §PLAN-LINK: creating a plan now also links the charges it already has, so the TRANSACTIONS
    // changed too — without the "Tx" tag the new subscription's own page would open on the cached
    // "no charges" answer, which is the very state this was written to end.
    addPlanned: b.mutation<{ ok: boolean; id: number; linked: number }, Record<string, unknown>>({
      query: (body) => ({ url: "/planned", method: "POST", body }),
      invalidatesTags: ["Planned", "Tx"],
    }),
    deletePlanned: b.mutation<unknown, number>({
      query: (id) => ({ url: `/planned/${id}`, method: "DELETE" }),
      invalidatesTags: ["Planned"],
    }),
    // §PLAN-LINK: re-run the back-link for ONE plan, from its own page. Invalidates `Tx` too —
    // the whole point is that transactions changed.
    relinkPlanned: b.mutation<{ linked: number; recategorised: number }, number>({
      query: (id) => ({ url: `/planned/${id}/relink`, method: "POST" }),
      invalidatesTags: ["Planned", "Tx"],
    }),
    // §SUB-STACK — reads plans and linked charges.
    getSubStack: b.query<SubStack, void>({ query: () => "/planned/stack", providesTags: ["Planned", "Tx"] }),
    // §PLAN-REPRICE: the body is EMPTY on purpose — the server reads the new amount from the ledger.
    acceptPlanPrice: b.mutation<AcceptPriceResult, number>({
      query: (id) => ({ url: `/planned/${id}/accept-price`, method: "POST" }),
      invalidatesTags: ["Planned"],
    }),
    updatePlanned: b.mutation<{ ok: boolean; linked: number }, { id: number; note?: string | null; category_id?: number | null; period_amount?: number; period?: "month" | "week"; period_count?: number }>({
      query: ({ id, ...body }) => ({ url: `/planned/${id}`, method: "PATCH", body }),
      invalidatesTags: ["Planned", "Tx"],
    }),
    dismissPlannedCandidate: b.mutation<{ ok: boolean }, string>({
      query: (merchant) => ({ url: "/planned/dismiss", method: "POST", body: { merchant } }),
      invalidatesTags: ["Planned"],
    }),
    // §HABITS → plan. The body is the merchant NAME alone: the amount, currency, start date and
    // category are read from the transactions by the server. The client only holds a UAH-converted
    // `monthly`, and sending that as `period_amount` would be §CUR-PLAN in reverse (a UAH figure
    // under the plan's own currency).
    planFromHabit: b.mutation<PlanFromHabit, string>({
      query: (merchant) => ({ url: "/planned/from-habit", method: "POST", body: { merchant } }),
      invalidatesTags: ["Planned"],
    }),
    detectPlanned: b.query<RecurringCandidate[], void>({
      query: () => "/planned/detect",
      providesTags: ["Planned"],
    }),
    applySubscriptionCategories: b.mutation<{ fixed: number }, void>({
      query: () => ({ url: "/planned/apply-categories", method: "POST" }),
      invalidatesTags: ["Tx", "Planned"],
    }),
    aiDetectPlanned: b.mutation<AiDetectResult, string>({
      query: (description) => ({ url: "/planned/ai-detect", method: "POST", body: { description } }),
    }),
    // owner-only user administration (D2)
    getAdminUsers: b.query<{ users: AdminUser[]; signup: "open" | "invite" }, void>({
      query: () => "/admin/users",
      providesTags: ["AdminUsers"],
    }),
    // §JEV-SHARED — live (the directory is written on every judgment), so no refresh button.
    getJevUsage: b.query<JevSharedUsage, void>({ query: () => "/admin/jev-usage" }),
    // Counters normally land once a day from the cron; this is for the moment right after
    // telling somebody "sign up and try it", when a day-old number is the useless one.
    refreshAdminStats: b.mutation<{ ok: boolean; updated: number; failed: string[] }, void>({
      query: () => ({ url: "/admin/users/refresh-stats", method: "POST" }),
      invalidatesTags: ["AdminUsers"],
    }),
    inviteUser: b.mutation<{ ok: boolean }, string>({
      query: (email) => ({ url: "/admin/users/invite", method: "POST", body: { email } }),
      invalidatesTags: ["AdminUsers"],
    }),
    setUserStatus: b.mutation<{ ok: boolean }, { id: string; status: "active" | "disabled" }>({
      query: ({ id, status }) => ({ url: `/admin/users/${id}/status`, method: "POST", body: { status } }),
      invalidatesTags: ["AdminUsers"],
    }),
    // setup
    getSetupStatus: b.query<SetupStatus, void>({ query: () => "/setup/status", providesTags: ["Setup"] }),
    // ROADMAP L5: preview then apply — the mutation renames rows, so it must invalidate anything
    // that shows a merchant name (lists, aggregates, the merchant page).
    getTranslitFixes: b.query<{ fixes: TranslitFix[] }, void>({ query: () => "/setup/merchants/translit" }),
    applyTranslitFixes: b.mutation<{ fixed: number; merchants: number; aliases: number }, void>({
      query: () => ({ url: "/setup/merchants/translit", method: "POST" }),
      invalidatesTags: ["Tx", "Summary", "Category"],
    }),
    syncAccounts: b.mutation<unknown, void>({
      query: () => ({ url: "/setup/sync-accounts", method: "POST" }),
      invalidatesTags: ["Setup", "Account", "Summary"],
    }),
    registerWebhook: b.mutation<unknown, void>({
      query: () => ({ url: "/setup/register-webhook", method: "POST" }),
      invalidatesTags: ["Setup"],
    }),
    registerTelegram: b.mutation<{ ok?: boolean; url?: string; error?: string }, void>({
      query: () => ({ url: "/setup/register-telegram", method: "POST" }),
    }),
    // §D1 — привʼязка ВЛАСНОГО чату. `owner_fallback` каже, що пуші і так ідуть у глобальний
    // чат власника: без нього «не привʼязано» читалось би як «не працює».
    getTelegramLink: b.query<{ configured: boolean; linked: boolean; owner_fallback: boolean }, void>({
      query: () => "/setup/telegram",
      providesTags: ["Telegram"],
    }),
    linkTelegram: b.mutation<{ url: string }, void>({
      query: () => ({ url: "/setup/telegram/link", method: "POST" }),
    }),
    unlinkTelegram: b.mutation<{ ok: boolean }, void>({
      query: () => ({ url: "/setup/telegram/unlink", method: "POST" }),
      invalidatesTags: ["Telegram"],
    }),
    tgProactive: b.mutation<{ sent: boolean; reason?: string }, void>({
      query: () => ({ url: "/tg/proactive", method: "POST" }),
    }),
    scanAlerts: b.mutation<{ sent: number }, void>({
      query: () => ({ url: "/alerts/scan", method: "POST" }),
      invalidatesTags: ["Tx"],
    }),
    backfillStart: b.mutation<{ total: number; next_in_ms?: number }, void>({
      query: () => ({ url: "/setup/backfill/start", method: "POST" }),
    }),
    backfillStep: b.mutation<{ done: boolean; progress: number; total: number; retry?: boolean; next_in_ms?: number }, void>({
      query: () => ({ url: "/setup/backfill/step", method: "POST" }),
      invalidatesTags: ["Tx", "Setup"],
    }),
    refreshRates: b.mutation<unknown, void>({
      query: () => ({ url: "/rates/refresh", method: "POST" }),
      // "Setup" too: the first-run checklist reads the cached-rate count from /setup/status, so
      // without it the step stays marked "not done" right after it succeeded.
      invalidatesTags: ["Summary", "Setup"],
    }),
    detectTransfers: b.mutation<{ marked: number }, void>({
      query: () => ({ url: "/transfers/detect", method: "POST" }),
      invalidatesTags: ["Tx"],
    }),
    // §F2 крок 2: AI-розмітка реальної категорії переказів/знять (батч, клієнт лупить).
    categorizeTransfers: b.mutation<{ categorized: number; remaining: number }, void>({
      query: () => ({ url: "/transfers/categorize", method: "POST" }),
      invalidatesTags: ["Tx"],
    }),
    getTransfersStatus: b.query<{ pending: number }, void>({ query: () => "/transfers/status", providesTags: ["Tx"] }),
    reviewTransfers: b.mutation<{ rows: TransferReviewRow[]; remaining: number }, number | void>({
      query: (limit) => ({ url: `/transfers/review${limit ? `?limit=${limit}` : ""}`, method: "POST" }),
      // не інвалідуємо Tx одразу — модалка сама покаже рядки; збереження оновить.
    }),
    saveTransferReview: b.mutation<{ ok: boolean; saved: number }, { items: { id: string; real_category_id: number | null; learn?: boolean }[] }>({
      query: (body) => ({ url: "/transfers/review/save", method: "POST", body }),
      invalidatesTags: ["Tx"],
    }),
    // §C2: перепрогнати один переказ через AI з підказкою користувача.
    reviewTransferOne: b.mutation<TransferReviewRow, { id: string; hint: string }>({
      query: (body) => ({ url: "/transfers/review/one", method: "POST", body }),
    }),
    getInsight: b.query<Insight | null, void>({ query: () => "/insight", providesTags: ["Insight"] }),
    generateInsight: b.mutation<Insight, number | void>({
      query: (days) => ({ url: `/insight/generate${days ? `?days=${days}` : ""}`, method: "POST" }),
      invalidatesTags: ["Insight"],
    }),
    // AI enrichment
    enrichTransaction: b.mutation<unknown, string>({
      query: (id) => ({ url: `/transactions/${id}/enrich`, method: "POST" }),
      invalidatesTags: (_r, _e, id) => ["Tx", { type: "Tx", id }],
    }),
    enrichPending: b.mutation<{ enriched: number; remaining: number }, void>({
      query: () => ({ url: "/enrich/pending", method: "POST" }),
      invalidatesTags: ["Tx"],
    }),
    getEnrichStatus: b.query<{ pending: number }, void>({ query: () => "/enrich/status", providesTags: ["Tx"] }),
    // advisor + profile
    getProfile: b.query<{ text: string }, void>({ query: () => "/profile", providesTags: ["Profile"] }),
    setProfile: b.mutation<unknown, string>({
      query: (text) => ({ url: "/profile", method: "PUT", body: { text } }),
      invalidatesTags: ["Profile"],
    }),
    getAdvice: b.query<Advice | null, void>({ query: () => "/advisor", providesTags: ["Advice"] }),
    getAdviceHistory: b.query<AdviceHistoryItem[], void>({ query: () => "/advisor/history", providesTags: ["Advice"] }),
    // §ADVICE-LOOP — record what was done with one suggestion. Invalidates "Advice" so the mark
    // shows immediately: the state lives beside the advice on the server, not inside it, and a
    // component holding stale advice would otherwise keep drawing the old badge.
    setSuggestionState: b.mutation<{ ok: boolean; key: string; state: SuggestionState }, { key: string; state: SuggestionState }>({
      query: ({ key, state }) => ({
        url: `/advisor/suggestions/${encodeURIComponent(key)}/state`,
        method: "POST", body: { state },
      }),
      invalidatesTags: ["Advice"],
    }),
    generateAdvice: b.mutation<Advice, void>({
      query: () => ({ url: "/advisor/generate", method: "POST" }),
      invalidatesTags: ["Advice"],
    }),
    clearAdviceHistory: b.mutation<{ ok: boolean }, void>({
      query: () => ({ url: "/advisor/history", method: "DELETE" }),
      invalidatesTags: ["Advice"],
    }),
    // One snapshot, addressed by its `generated_at` — the only identity these entries have
    // (they are a JSON array in `app_state`, so an index would shift under a concurrent delete).
    deleteAdviceHistoryEntry: b.mutation<{ ok: boolean; left: number }, number>({
      query: (at) => ({ url: `/advisor/history/${at}`, method: "DELETE" }),
      invalidatesTags: ["Advice"],
    }),
    chatAdvice: b.mutation<{ reply: string }, { messages: { role: "user" | "assistant"; content: string }[]; attachedTxIds?: string[] }>({
      query: (body) => ({ url: "/advisor/chat", method: "POST", body }),
    }),
    evaluateGroup: b.mutation<StructuredInsight, number>({
      query: (id) => ({ url: `/events/${id}/ai`, method: "POST" }),
    }),
    chatGroup: b.mutation<{ reply: string }, { id: number; messages: { role: "user" | "assistant"; content: string }[] }>({
      query: ({ id, messages }) => ({ url: `/events/${id}/chat`, method: "POST", body: { messages } }),
    }),
    chatTx: b.mutation<
      { reply: string; applied?: { category_id?: number | null; category_name?: string | null; is_transfer?: boolean; understanding?: string } },
      { id: string; messages: { role: "user" | "assistant"; content: string }[] }
    >({
      query: ({ id, messages }) => ({ url: `/transactions/${id}/chat`, method: "POST", body: { messages } }),
      // Оновлення категорії/переказу застосовується на бекенді — перечитуємо транзакцію.
      invalidatesTags: (_r, _e, { id }) => ["Tx", { type: "Tx", id }, "Summary"],
    }),
    // §A1: шар фактів. Підтвердження/видалення факту з коригуванням рухає burn/runway →
    // інвалідуємо Tx/Summary/Advice, щоб цифри всюди перерахувались.
    // §MEMORY. Tagged «Chat» too: a finished conversation is what changes it.
    getMemory: b.query<MemoryList, void>({ query: () => "/memory", providesTags: ["Memory", "Chat"] }),
    addMemory: b.mutation<{ id: number }, { text: string; horizon: MemoryHorizon }>({
      query: (body) => ({ url: "/memory", method: "POST", body }), invalidatesTags: ["Memory"],
    }),
    patchMemory: b.mutation<{ ok: boolean }, { id: number; text?: string; pinned?: boolean; status?: "active" | "archived" }>({
      query: ({ id, ...body }) => ({ url: `/memory/${id}`, method: "PATCH", body }), invalidatesTags: ["Memory"],
    }),
    deleteMemory: b.mutation<{ ok: boolean }, number>({
      query: (id) => ({ url: `/memory/${id}`, method: "DELETE" }), invalidatesTags: ["Memory"],
    }),
    getFacts: b.query<Fact[], void>({ query: () => "/facts", providesTags: ["Fact"] }),
    // §CHAT-SYNC: розмови з порадником живуть на сервері, а не в localStorage — тому телефон і
    // ноутбук бачать одну й ту саму стрічку. Відповідь моделі сюди НЕ ходить: вона стрімиться
    // через `lib/aiStream.ts` (у RTK Query немає стану «відповідь ще пишеться»).
    getChats: b.query<ChatSummary[], void>({ query: () => "/chats", providesTags: ["Chat"] }),
    getChat: b.query<ChatDetail, string>({
      query: (id) => `/chats/${encodeURIComponent(id)}`, providesTags: ["Chat"],
    }),
    createChat: b.mutation<{ ok: boolean }, { id: string; title?: string }>({
      query: (body) => ({ url: "/chats", method: "POST", body }), invalidatesTags: ["Chat"],
    }),
    renameChat: b.mutation<{ ok: boolean }, { id: string; title: string }>({
      query: ({ id, title }) => ({ url: `/chats/${encodeURIComponent(id)}`, method: "PATCH", body: { title } }),
      invalidatesTags: ["Chat"],
    }),
    deleteChat: b.mutation<{ ok: boolean }, string>({
      query: (id) => ({ url: `/chats/${encodeURIComponent(id)}`, method: "DELETE" }), invalidatesTags: ["Chat"],
    }),
    // Хід КОРИСТУВАЧА. Хід асистента пише сервер, коли відповідь готова (див. роут стріму).
    appendChatMessage: b.mutation<{ ok: boolean }, { id: string; content: string; title?: string }>({
      query: ({ id, ...body }) => ({ url: `/chats/${encodeURIComponent(id)}/messages`, method: "POST", body }),
      invalidatesTags: ["Chat"],
    }),
    truncateChat: b.mutation<{ ok: boolean }, { id: string; keep: number }>({
      query: ({ id, keep }) => ({ url: `/chats/${encodeURIComponent(id)}/truncate`, method: "POST", body: { keep } }),
      invalidatesTags: ["Chat"],
    }),
    importChats: b.mutation<{ imported: number }, { chats: unknown[] }>({
      query: (body) => ({ url: "/chats/import", method: "POST", body }), invalidatesTags: ["Chat"],
    }),
    // §PUSH: браузерні сповіщення. Сам пуш порожній — текст сервіс-воркер забирає вже по сесії
    // (див. `worker/lib/messaging/webpush.ts`), тож підписка це лише endpoint.
    getPushStatus: b.query<PushStatus, void>({ query: () => "/push/key", providesTags: ["Push"] }),
    subscribePush: b.mutation<{ ok: boolean }, string>({
      query: (endpoint) => ({ url: "/push/subscribe", method: "POST", body: { endpoint } }),
      invalidatesTags: ["Push"],
    }),
    unsubscribePush: b.mutation<{ ok: boolean }, string>({
      query: (endpoint) => ({ url: "/push/unsubscribe", method: "POST", body: { endpoint } }),
      invalidatesTags: ["Push"],
    }),
    testPush: b.mutation<PushSendResult, void>({ query: () => ({ url: "/push/test", method: "POST" }) }),
    // §BACKUP: копії даних поза Durable Object. Список і видалення — звичайні запити; сам файл
    // качається прямим посиланням (браузер має зберегти його на диск, а не покласти в стор).
    /**
     * §MCP: the bearer token an MCP client holds. The mutation's response is the ONLY time the
     * token exists on the client — nothing caches it, and the status query can never return it.
     */
    getMcp: b.query<McpStatus, void>({ query: () => "/account/mcp", providesTags: ["Mcp"] }),
    issueMcpToken: b.mutation<McpToken, void>({
      query: () => ({ url: "/account/mcp", method: "POST" }), invalidatesTags: ["Mcp"],
    }),
    revokeMcpToken: b.mutation<McpStatus, void>({
      query: () => ({ url: "/account/mcp", method: "DELETE" }), invalidatesTags: ["Mcp"],
    }),
    // §QUICK-ADD: the write-only phone token — same once-only rule as the MCP one above.
    getQuickAdd: b.query<QuickAddStatus, void>({ query: () => "/account/quick-add", providesTags: ["QuickAdd"] }),
    issueQuickAddToken: b.mutation<QuickAddToken, void>({
      query: () => ({ url: "/account/quick-add", method: "POST" }), invalidatesTags: ["QuickAdd"],
    }),
    revokeQuickAddToken: b.mutation<QuickAddStatus, void>({
      query: () => ({ url: "/account/quick-add", method: "DELETE" }), invalidatesTags: ["QuickAdd"],
    }),
    getBackups: b.query<BackupList, void>({ query: () => "/backups", providesTags: ["Backup"] }),
    runBackup: b.mutation<{ ok: boolean; size: number }, void>({
      query: () => ({ url: "/backups/run", method: "POST" }), invalidatesTags: ["Backup"],
    }),
    deleteBackup: b.mutation<{ ok: boolean }, string>({
      query: (name) => ({ url: `/backups/${encodeURIComponent(name)}`, method: "DELETE" }),
      invalidatesTags: ["Backup"],
    }),
    // Відновлення інвалідує ВСЕ: після нього в базі інші рядки, ніж ті, що зараз на екранах.
    restoreBackup: b.mutation<RestoreResult, { name?: string; file?: string }>({
      query: ({ name, file }) => ({
        url: `/backups/restore?confirm=RESTORE${name ? `&name=${encodeURIComponent(name)}` : ""}`,
        method: "POST",
        ...(file ? { body: file, headers: { "content-type": "application/json" } } : {}),
      }),
      invalidatesTags: (_r, _e) => ["Backup", "Tx", "Account", "Summary", "Budget", "Planned",
        "Setup", "Insight", "Advice", "Event", "Category", "Goal", "Report", "Fact",
        "Notification", "SavedFilter", "Knowledge", "Frequent", "Job", "Chat"],
    }),
    // Канал зворотного зв'язку. Відкритий і для демо: людина, яка вперше бачить застосунок, —
    // саме та, хто помітить незрозуміле, і форма, доступна лише після реєстрації, збирає відгуки
    // від тих, хто вже проминув зламане місце.
    getFeedbackContact: b.query<FeedbackContact, void>({ query: () => "/feedback/contact" }),
    sendFeedback: b.mutation<{ ok: boolean }, { kind: FeedbackKind; message: string; email?: string; page?: string }>({
      query: (body) => ({ url: "/feedback", method: "POST", body }), invalidatesTags: ["Feedback"],
    }),
    getAdminFeedback: b.query<AdminFeedback, void>({ query: () => "/admin/feedback", providesTags: ["Feedback"] }),
    markFeedbackHandled: b.mutation<{ ok: boolean }, { id: number; on: boolean }>({
      query: ({ id, on }) => ({ url: `/admin/feedback/${id}/handled`, method: "POST", body: { on } }),
      invalidatesTags: ["Feedback"],
    }),
    // Прибрати з денного лічильника демо власні заходи: власник відкриває пісочницю постійно,
    // тестуючи, і сам робить шум у єдиному числі, яке мало відповісти «чи хтось дивиться».
    discountDemoVisits: b.mutation<{ ok: boolean }, { day: string; n?: number }>({
      query: ({ day, n = 1 }) => ({ url: `/admin/feedback/demo/${day}/discount`, method: "POST", body: { n } }),
      invalidatesTags: ["Feedback"],
    }),
    // §A5: корпус знань — заводські доки + власні нотатки користувача.
    getKnowledge: b.query<KnowledgeList, void>({ query: () => "/knowledge", providesTags: ["Knowledge"] }),
    getKnowledgeDoc: b.query<KnowledgeDocFull, string>({ query: (id) => `/knowledge/${encodeURIComponent(id)}`, providesTags: ["Knowledge"] }),
    createKnowledgeDoc: b.mutation<{ ok: boolean; id: string }, { title: string; summary?: string; body: string }>({
      query: (body) => ({ url: "/knowledge", method: "POST", body }), invalidatesTags: ["Knowledge"],
    }),
    saveKnowledgeDoc: b.mutation<{ ok: boolean }, { id: string; title?: string; summary?: string; body: string; enabled?: boolean }>({
      query: ({ id, ...body }) => ({ url: `/knowledge/${encodeURIComponent(id)}`, method: "PUT", body }), invalidatesTags: ["Knowledge"],
    }),
    // Для власної нотатки — видалення; для заводського доку — повернення до заводського тексту.
    deleteKnowledgeDoc: b.mutation<{ ok: boolean }, string>({
      query: (id) => ({ url: `/knowledge/${encodeURIComponent(id)}`, method: "DELETE" }), invalidatesTags: ["Knowledge"],
    }),
    // §H: детермінований Індекс фінздоров'я. Провайдить Advice → перерахунок при зміні фактів/порад.
    /**
     * §HEALTH — tagged by what it actually READS (2026-08-27).
     *
     * It was `["Advice"]`, which is not one of its inputs: the score is built from account balances
     * (the cushion and the debt) and from transactions (the levels, the burn, the income series).
     * So a new transaction or a balance sync left the Dashboard's health badge showing the previous
     * answer for as long as the page stayed mounted — a stale number beside fresh ones, which is
     * the shape of staleness nobody notices because the figure is plausible either way.
     */
    getHealth: b.query<FinanceHealth, void>({ query: () => "/analytics/health", providesTags: ["Tx", "Account", "Advice"] }),
    // Спарклайни (6-міс тренд у списках категорій/мерчантів). Оновлюється з новими операціями.
    getSpark: b.query<SparkData, void>({ query: () => "/analytics/spark", providesTags: ["Summary"] }),
    // §HABITS: що зʼявилось у регулярних витратах і що замовкло. Вікно фіксоване (9 міс) —
    // параметрів нема, тож і кешується один раз на зміну операцій.
    // `Planned` too: the list now hides merchants with a declared or dismissed plan, so without
    // this tag a row would stay on screen after its own action.
    getHabits: b.query<Habits, void>({ query: () => "/analytics/habits", providesTags: ["Tx", "Planned"] }),
    // §WEEKDAY: витрати за днями тижня. Тег `Tx` — правка операції може змінити і день, і суму.
    // Either a preset (the standalone card) or explicit bounds (the Trends tab, which shares the
    // page window). Both reach the same canon — the point of §WEEKDAY is that there is one.
    getWeekday: b.query<WeekdayAnalytics, { preset?: Preset; from?: number; to?: number; currency?: number | null } | void>({
      query: (a) => {
        const q = a?.from != null && a?.to != null
          ? `from=${a.from}&to=${a.to}`
          : `preset=${a?.preset ?? "month"}`;
        return `/analytics/weekday?${q}${a?.currency ? `&currency=${a.currency}` : ""}`;
      },
      providesTags: ["Tx"],
    }),
    // §WEEKDAY on the day-of-month axis. Server-side for the same two reasons: the date has to be
    // read in APP_TZ, and the sum has to be divided by how many times that date occurred.
    getDayOfMonth: b.query<DomAnalytics, { from: number; to: number; currency?: number | null }>({
      query: ({ from, to, currency }) =>
        `/analytics/day-of-month?from=${from}&to=${to}${currency ? `&currency=${currency}` : ""}`,
      providesTags: ["Tx"],
    }),
    getMonthlyHistory: b.query<MonthlyHistory, { months?: number } | void>({
      query: (a) => `/analytics/monthly-history?months=${a?.months ?? 6}`,
      providesTags: ["Tx"],
    }),
    getAutoBudget: b.query<AutoBudget, { trim?: number } | void>({
      query: (a) => `/budgets/auto?trim=${a?.trim ?? 10}`,
      providesTags: ["Budget", "Tx"],
    }),
    applyAutoBudget: b.mutation<{ ok: boolean; applied: number }, { items: { category_id: number; amount: number }[] }>({
      query: (body) => ({ url: "/budgets/auto", method: "POST", body }),
      invalidatesTags: ["Budget", "Summary"],
    }),
    getSavedFilters: b.query<SavedFilter[], void>({
      query: () => "/settings/saved-filters", providesTags: ["SavedFilter"],
    }),
    saveFilter: b.mutation<SavedFilter[], { name: string; query: string }>({
      query: (body) => ({ url: "/settings/saved-filters", method: "POST", body }),
      invalidatesTags: ["SavedFilter"],
    }),
    deleteSavedFilter: b.mutation<SavedFilter[], string>({
      query: (id) => ({ url: `/settings/saved-filters/${id}`, method: "DELETE" }),
      invalidatesTags: ["SavedFilter"],
    }),
    search: b.query<SearchResults, string>({
      query: (q) => `/search?q=${encodeURIComponent(q)}`,
      providesTags: ["Tx"],
    }),
    getNetworth: b.query<Networth, number | void>({
      query: (months) => `/analytics/networth?months=${months ?? 12}`,
      providesTags: ["Summary", "Account"],
    }),
    // Cashflow-календар очікуваних списань. Залежить від планів/підписок і подушки.
    getCashflowCalendar: b.query<CashflowCalendar, { from?: number; to?: number } | void>({
      query: (a) => { const p = new URLSearchParams(); if (a?.from) p.set("from", String(a.from)); if (a?.to) p.set("to", String(a.to)); const q = p.toString(); return `/analytics/cashflow-calendar${q ? `?${q}` : ""}`; },
      providesTags: ["Summary", "Planned"],
    }),
    // §SPLIT: частини транзакції. Зміна рухає категорійну аналітику → інвалідуємо Tx/Summary/Advice.
    getTxSplits: b.query<TxSplit[], string>({ query: (id) => `/transactions/${id}/splits`, providesTags: (_r, _e, id) => [{ type: "Tx", id }] }),
    setTxSplits: b.mutation<{ ok: boolean; count: number }, { id: string; splits: { category_id: number; amount: number }[] }>({
      query: ({ id, splits }) => ({ url: `/transactions/${id}/splits`, method: "PUT", body: { splits } }),
      invalidatesTags: (_r, _e, { id }) => ["Tx", { type: "Tx", id }, "Summary", "Advice"],
    }),
    // §COMPENSATION: «мені скинули за це гроші». Міняє суму витрати в аналітиці → інвалідуємо
    // те саме, що й спліт (Tx/Summary/Advice), інакше Головна й Порадник лишились би зі старим числом.
    getReimbursement: b.query<Reimbursement, string>({
      query: (id) => `/transactions/${id}/reimbursement`,
      providesTags: (_r, _e, id) => [{ type: "Tx", id }],
    }),
    getReimbursementUsage: b.query<ReimbursementUsage, string>({
      query: (id) => `/transactions/${id}/reimbursement-usage`,
      providesTags: (_r, _e, id) => [{ type: "Tx", id }],
    }),
    // Розподіл міняє суму витрати І дохід джерела → інвалідуємо весь Tx, не лише цю операцію.
    setReimbursement: b.mutation<
      { ok: boolean; reimbursed: number },
      { id: string; manual_amount?: number | null; allocations: { source_id: string; amount?: number | null }[] }
    >({
      query: ({ id, ...body }) => ({ url: `/transactions/${id}/reimbursement`, method: "PUT", body }),
      invalidatesTags: (_r, _e, { id }) => ["Tx", { type: "Tx", id }, "Summary", "Advice"],
    }),
    // §PLAN-SETTLE: «this charge paid that subscription's cycle» — moves the plan's state only.
    getPlanSettlement: b.query<PlanSettlement, string>({
      query: (id) => `/transactions/${id}/plan-settlement`,
      providesTags: (_r, _e, id) => [{ type: "Tx", id }],
    }),
    setPlanSettlement: b.mutation<{ ok: boolean }, { id: string; plan_id: number | null }>({
      query: ({ id, ...body }) => ({ url: `/transactions/${id}/plan-settlement`, method: "PUT", body }),
      invalidatesTags: (_r, _e, { id }) => [{ type: "Tx", id }, "Planned"],
    }),
    addFact: b.mutation<{ id: number | null }, FactInput>({
      query: (body) => ({ url: "/facts", method: "POST", body }),
      invalidatesTags: ["Fact", "Tx", "Summary", "Advice"],
    }),
    confirmFact: b.mutation<{ ok: boolean }, { id: number; on: boolean }>({
      query: ({ id, on }) => ({ url: `/facts/${id}/confirm`, method: "POST", body: { on } }),
      invalidatesTags: ["Fact", "Tx", "Summary", "Advice"],
    }),
    deleteFact: b.mutation<{ ok: boolean }, number>({
      query: (id) => ({ url: `/facts/${id}`, method: "DELETE" }),
      invalidatesTags: ["Fact", "Tx", "Summary", "Advice"],
    }),
    // Центр сповіщень. Стрічку тягне і сторінка, і бейдж на дзвіночку — один тег «Notification».
    getNotifications: b.query<NotificationFeed, { kind?: string | null; limit?: number } | void>({
      query: (a) => {
        const p = new URLSearchParams();
        if (a?.kind) p.set("kind", a.kind);
        if (a?.limit) p.set("limit", String(a.limit));
        const q = p.toString();
        return `/notifications${q ? `?${q}` : ""}`;
      },
      providesTags: ["Notification"],
    }),
    markNotificationsRead: b.mutation<{ ok: boolean; unread: number }, number[]>({
      query: (ids) => ({ url: "/notifications/read", method: "POST", body: { ids } }),
      invalidatesTags: ["Notification"],
    }),
    markAllNotificationsRead: b.mutation<{ ok: boolean; unread: number }, void>({
      query: () => ({ url: "/notifications/read-all", method: "POST" }),
      invalidatesTags: ["Notification"],
    }),
    clearNotifications: b.mutation<{ ok: boolean }, void>({
      query: () => ({ url: "/notifications", method: "DELETE" }),
      invalidatesTags: ["Notification"],
    }),
    generateNotifications: b.mutation<{ created: number; pushed: number; pruned: number; skipped: string[] }, void>({
      query: () => ({ url: "/notifications/generate", method: "POST" }),
      invalidatesTags: ["Notification"],
    }),
    getNotifPrefs: b.query<NotifPrefs, void>({ query: () => "/notifications/prefs", providesTags: ["Notification"] }),
    setNotifPrefs: b.mutation<NotifPrefs, Partial<NotifPrefs>>({
      query: (body) => ({ url: "/notifications/prefs", method: "PUT", body }),
      invalidatesTags: ["Notification"],
    }),
    // §DIGEST-HOUR — коли саме застосунок говорить (а не що саме він каже).
    getNotifSchedule: b.query<NotifSchedule, void>({ query: () => "/notifications/schedule", providesTags: ["Notification"] }),
    setNotifSchedule: b.mutation<NotifSchedule, number>({
      query: (hour) => ({ url: "/notifications/schedule", method: "PUT", body: { hour } }),
      invalidatesTags: ["Notification"],
    }),

    // §P2.1 — внески в ціль. `current` тепер SUM цих рядків, тож будь-яка мутація тут
    // інвалідує і сам список цілей.
    getGoalContributions: b.query<GoalContribution[], number>({
      query: (id) => `/goals/${id}/contributions`,
      providesTags: (_r, _e, id) => [{ type: "Goal", id }],
    }),
    addGoalContribution: b.mutation<{ ok: boolean; current: number }, { id: number; amount: number; note?: string }>({
      query: ({ id, ...body }) => ({ url: `/goals/${id}/contributions`, method: "POST", body }),
      invalidatesTags: (_r, _e, { id }) => ["Goal", { type: "Goal", id }],
    }),
    deleteGoalContribution: b.mutation<{ ok: boolean; current: number }, { id: number; cid: number }>({
      query: ({ id, cid }) => ({ url: `/goals/${id}/contributions/${cid}`, method: "DELETE" }),
      invalidatesTags: (_r, _e, { id }) => ["Goal", { type: "Goal", id }],
    }),

    // §A6 — довгі AI-генерації у фоні. Ставимо задачу й одразу відпускаємо користувача;
    // `JobsProvider` сам довідається про «готово» і оновить потрібний екран.
    createJob: b.mutation<{ job_id: number; created: boolean }, { kind: AiJobKind; params?: unknown }>({
      query: (body) => ({ url: "/jobs", method: "POST", body }),
      invalidatesTags: ["Job"],
    }),
    getJobs: b.query<{ items: AiJob[] }, void>({
      query: () => "/jobs",
      providesTags: ["Job"],
    }),
    // Без інвалідації: тост уже показано, і зайвий рефетч лише повернув би той самий список.
    markJobSeen: b.mutation<{ ok: boolean }, number>({
      query: (id) => ({ url: `/jobs/${id}/seen`, method: "POST" }),
      // `markSeen` WRITES, so the list that showed the job has to be refetched. Without this the
      // dismissed job stayed in `/jobs` until the next poll — and §A6 turns polling OFF when no
      // job is active (`pollingInterval: 0`), which is precisely the moment this fires. So the
      // toast came back on the next mount and the button looked like it had done nothing.
      invalidatesTags: ["Job"],
    }),
  }),
});

export const {
  useGetMeQuery,
  useLogoutMutation,
  useEraseMyDataMutation,
  useLogoutAllMutation,
  useGetSummaryQuery,
  useGetAccountsQuery,
  useGetArchivedAccountsQuery,
  useGetFundsQuery,
  useGetAccountsHistoryQuery,
  useAddManualAccountMutation,
  useEditManualAccountMutation,
  useSetAccountTitleMutation,
  useSetAccountMetaMutation,
  useSetAccountActiveMutation,
  useDeleteAccountMutation,
  useGetRatesQuery,
  useGetBaseCurrencyQuery,
  useSetBaseCurrencyMutation,
  useGetCategoriesQuery,
  useGetTxChatQuery,
  useGetCategoryOverviewQuery,
  useGetCategoryShapeQuery,
  useGetAiChangesQuery,
  useGetTxAiChangesQuery,
  useRevertAiChangeMutation,
  useGetRulesQuery,
  useLazyPreviewRuleQuery,
  useCreateRuleMutation,
  useDeleteRuleMutation,
  useApplyRuleMutation,
  useCreateCategoryMutation,
  useUpdateCategoryMutation,
  useDeleteCategoryMutation,
  useLazyGetCategoryUsageQuery,
  useGetEventsQuery,
  useGetEventQuery,
  useCreateEventMutation,
  useSetEventBudgetMutation,
  useAddEventPlannedMutation,
  useDeleteEventPlannedMutation,
  useDeleteEventMutation,
  useGetBudgetsQuery,
  useGetBudgetStatusQuery,
  useGetBudgetHistoryQuery,
  useGetPlannedQuery,
  useGetAiUsageQuery,
  useGetConnectionsQuery,
  useGetCredentialsQuery,
  usePutCredentialMutation,
  useDeleteCredentialMutation,
  useCsvPreviewMutation,
  useCsvCommitMutation,
  useGetPlannedActualsQuery,
  useGetPeriodModeQuery,
  useSetPeriodModeMutation,
  useGetAiModelsQuery,
  useSetAiModelMutation,
  useGetReportsQuery,
  useGetReportQuery,
  useGenerateReportMutation,
  useDeleteReportMutation,
  useGetTransactionsQuery,
  useParseQueryQuery,
  useGetTransactionQuery,
  useGetByCategoryQuery,
  useGetSafeToSpendQuery,
  useGetCapitalTrendQuery,
  useGetMerchantQuery,
  useGetOverviewQuery,
  useGetMonthlyHistoryQuery,
  useGetCurrenciesQuery,
  useGetForecastQuery,
  useGetIncomeAnalyticsQuery,
  useGetSpendingShapeQuery,
  useGetSubscriptionOverviewQuery,
  useGetUpcomingSubsQuery,
  useGetReceiptItemsQuery,
  useGetPatternsQuery,
  useGetPriceDriftQuery,
  useGetFxCostQuery,
  useGetCashProjectionQuery,
  useGetSpendProfileQuery,
  useGetMomentumQuery,
  useGetIncomeSplitQuery,
  useGetSpendFloorQuery,
  useGetCommittedQuery,
  useGetPaydayEffectQuery,
  useGetIncomeRhythmQuery,
  useGetFxExposureQuery,
  useGetCompareQuery,
  useGetCategoryDrillQuery,
  useGetSliceDrillQuery,
  useGetSearchSettingsQuery,
  useSetSearchEnabledMutation,
  useIndexSearchBatchMutation,
  useGetTaxStatusQuery,
  useGetTaxBusinessQuery,
  useUpdateTaxProfileMutation,
  useMarkTaxPaidMutation,
  useSetTxBusinessMutation,
  useSetAccountBusinessMutation,
  useBackfillTaxRatesMutation,
  useGetTaxLedgerQuery,
  useLazyGetTaxPaymentCandidatesQuery,
  useGetRegWatchQuery,
  useCheckRegSourcesMutation,
  useAddRegSourceMutation,
  useUnmuteRegSourceMutation,
  useRemoveRegSourceMutation,
  useSaveRequisiteMutation,
  useGetGoalsQuery,
  useCreateGoalMutation,
  useUpdateGoalMutation,
  useDeleteGoalMutation,
  useAddTransactionMutation,
  useAddTransferMutation,
  useGetFrequentTxQuery,
  useEditTransactionMutation,
  useDeleteTransactionMutation,
  useSetTransactionAmountMutation,
  useBulkEditTransactionsMutation,
  useGetSimilarQuery,
  useGetWhyQuery,
  useGetGoalProgressQuery,
  useSetEventGoalMutation,
  useSetBudgetMutation,
  useRemoveBudgetMutation,
  useProposeBudgetsMutation,
  useBudgetChatMutation,
  useAddPlannedMutation,
  useDeletePlannedMutation,
  useDetectPlannedQuery,
  useAiDetectPlannedMutation,
  useGetSetupStatusQuery,
  useGetAdminUsersQuery,
  useGetJevUsageQuery,
  useRefreshAdminStatsMutation,
  useInviteUserMutation,
  useSetUserStatusMutation,
  useGetTranslitFixesQuery,
  useApplyTranslitFixesMutation,
  useSyncAccountsMutation,
  useRegisterWebhookMutation,
  useRegisterTelegramMutation,
  useTgProactiveMutation,
  useScanAlertsMutation,
  useBackfillStartMutation,
  useBackfillStepMutation,
  useRefreshRatesMutation,
  useDetectTransfersMutation,
  useApplySubscriptionCategoriesMutation,
  useUpdatePlannedMutation,
  useRelinkPlannedMutation,
  useAcceptPlanPriceMutation,
  useGetSubStackQuery,
  useDismissPlannedCandidateMutation,
  usePlanFromHabitMutation,
  useCategorizeTransfersMutation,
  useReviewTransfersMutation,
  useSaveTransferReviewMutation,
  useReviewTransferOneMutation,
  useGetTransfersStatusQuery,
  useGetInsightQuery,
  useGenerateInsightMutation,
  useEnrichTransactionMutation,
  useEnrichPendingMutation,
  useGetEnrichStatusQuery,
  useGetProfileQuery,
  useSetProfileMutation,
  useGetAdviceQuery,
  useGetAdviceHistoryQuery,
  useSetSuggestionStateMutation,
  useGenerateAdviceMutation,
  useClearAdviceHistoryMutation,
  useDeleteAdviceHistoryEntryMutation,
  useChatAdviceMutation,
  useEvaluateGroupMutation,
  useChatGroupMutation,
  useChatTxMutation,
  useGetMemoryQuery, useAddMemoryMutation, usePatchMemoryMutation, useDeleteMemoryMutation, useGetFactsQuery,
  useGetPushStatusQuery,
  useSubscribePushMutation,
  useUnsubscribePushMutation,
  useTestPushMutation,
  useGetMcpQuery,
  useIssueMcpTokenMutation,
  useRevokeMcpTokenMutation,
  useGetQuickAddQuery,
  useIssueQuickAddTokenMutation,
  useRevokeQuickAddTokenMutation,
  useGetBackupsQuery,
  useRunBackupMutation,
  useDeleteBackupMutation,
  useRestoreBackupMutation,
  useGetFeedbackContactQuery,
  useSendFeedbackMutation,
  useGetAdminFeedbackQuery,
  useMarkFeedbackHandledMutation,
  useDiscountDemoVisitsMutation,
  useGetChatsQuery,
  useGetChatQuery,
  useCreateChatMutation,
  useRenameChatMutation,
  useDeleteChatMutation,
  useAppendChatMessageMutation,
  useTruncateChatMutation,
  useImportChatsMutation,
  useGetKnowledgeQuery,
  useLazyGetKnowledgeDocQuery,
  useCreateKnowledgeDocMutation,
  useSaveKnowledgeDocMutation,
  useDeleteKnowledgeDocMutation,
  useGetHealthQuery,
  useGetSparkQuery,
  useGetWeekdayQuery,
  useGetDayOfMonthQuery,
  useGetHabitsQuery,
  useGetNetworthQuery,
  useLazySearchQuery,
  useLazyGetAutoBudgetQuery,
  useApplyAutoBudgetMutation,
  useGetSavedFiltersQuery,
  useSaveFilterMutation,
  useDeleteSavedFilterMutation,
  useGetCashflowCalendarQuery,
  useGetTxSplitsQuery,
  useSetTxSplitsMutation,
  useGetReimbursementQuery,
  useGetReimbursementUsageQuery,
  useSetReimbursementMutation,
  useGetPlanSettlementQuery,
  useSetPlanSettlementMutation,
  useAddFactMutation,
  useConfirmFactMutation,
  useDeleteFactMutation,
  useGetNotificationsQuery,
  useMarkNotificationsReadMutation,
  useMarkAllNotificationsReadMutation,
  useClearNotificationsMutation,
  useGenerateNotificationsMutation,
  useGetNotifPrefsQuery,
  useSetNotifPrefsMutation,
  useGetNotifScheduleQuery,
  useSetNotifScheduleMutation,
  useGetGoalContributionsQuery,
  useAddGoalContributionMutation,
  useDeleteGoalContributionMutation,
  useCreateJobMutation,
  useGetTelegramLinkQuery,
  useLinkTelegramMutation,
  useUnlinkTelegramMutation,
  useGetJobsQuery,
  useMarkJobSeenMutation,
} = api;
