import { useState } from "react";
import { Link } from "react-router-dom";
import { useT } from "../../i18n/index.ts";
import { Icon } from "../ui/Icon.tsx";
import { Money } from "../ui/Money.tsx";
import { Select } from "../ui/Select.tsx";
import { ErrorNote } from "../ui/ErrorNote.tsx";
import { toast } from "../../lib/toast.ts";
import { errText } from "../../lib/errors.ts";
import { formatMinor, currencySign } from "../../lib/format.ts";
import { useGetPlanSettlementQuery, useSetPlanSettlementMutation } from "../../store/api.ts";

/**
 * §PLAN-SETTLE — «this charge paid that subscription's cycle».
 *
 * For a bill that folds the subscription into a bigger charge (Cloudflare: $5 plan + usage, taken as
 * two card charges of neither size). The plan then counts its cycle as paid at its DECLARED price;
 * this operation's own amount stays where it is — not in the plan's price history, not in «already
 * paid». Rendered only for an outflow that is not already a plan's own charge (`planned_id`).
 */
export function TxPlanSettle({ txId }: { txId: string }) {
  const t = useT();
  const { data, error, refetch } = useGetPlanSettlementQuery(txId);
  const [save, { isLoading }] = useSetPlanSettlementMutation();
  const [editing, setEditing] = useState(false);
  const [pick, setPick] = useState<number | null>(null);

  async function commit(planId: number | null) {
    try {
      await save({ id: txId, plan_id: planId }).unwrap();
      toast.success(t(planId == null ? "ps.toastCleared" : "ps.toastSaved"));
      setEditing(false);
    } catch (e) { toast.error(errText(e)); }
  }

  // C17: a failed read must not look like «this paid no subscription».
  if (error) return <ErrorNote error={error} what={t("ps.title")} onRetry={refetch} />;
  if (!data || (!data.plan && data.options.length === 0)) return null;

  if (data.plan && !editing) {
    const p = data.plan;
    return (
      <div className="card split-card">
        <div className="section-head">
          <h3>{t("ps.title")}</h3>
          <button className="btn sm ghost" onClick={() => { setPick(p.id); setEditing(true); }}>{t("common.edit")}</button>
        </div>
        <div className="split-view">
          <div className="split-vrow">
            <span className="split-cat"><Link to={`/subs/${p.id}`}>{p.title}</Link></span>
            {p.period_amount != null && <span className="split-amt"><Money minor={p.period_amount} currency={p.currency_code} /></span>}
          </div>
        </div>
        <p className="split-empty-s" style={{ marginTop: 10 }}>{t("ps.setDesc")}</p>
        <button className="btn sm ghost" style={{ marginTop: 10 }} disabled={isLoading} onClick={() => commit(null)}>{t("ps.removeBtn")}</button>
      </div>
    );
  }

  if (!editing) {
    return (
      <div className="card split-card">
        <div className="split-empty">
          <div>
            <div className="split-empty-t">{t("ps.emptyTitle")}</div>
            <div className="split-empty-s">{t("ps.emptyDesc")}</div>
          </div>
          <button className="btn sm" onClick={() => { setPick(null); setEditing(true); }}><Icon name="repeat" /> {t("ps.specifyBtn")}</button>
        </div>
      </div>
    );
  }

  const options = data.options.map((o) => ({
    value: o.id,
    label: o.title,
    hint: o.period_amount != null ? `${formatMinor(o.period_amount, { decimals: false })} ${currencySign(o.currency_code)}` : null,
  }));
  return (
    <div className="card split-card">
      <div className="section-head"><h3>{t("ps.title")}</h3></div>
      <Select value={pick} options={options} searchable placeholder={t("ps.pickPlaceholder")}
        onChange={(v) => setPick(v == null ? null : Number(v))} />
      <p className="split-empty-s" style={{ marginTop: 10 }}>{t("ps.setDesc")}</p>
      <div className="split-actions">
        <button className="btn sm ghost" onClick={() => setEditing(false)}>{t("common.cancel")}</button>
        <button className="btn sm primary" disabled={isLoading || pick == null} onClick={() => commit(pick)}>{t("common.save")}</button>
      </div>
    </div>
  );
}
