import { useEffect, useState } from "react";
import { useSetTransactionAmountMutation } from "../../store/api.ts";
import { useT } from "../../i18n/index.ts";
import { currencySign } from "../../lib/format.ts";
import { toast } from "../../lib/toast.ts";
import { errText } from "../../lib/errors.ts";
import type { HandSide } from "../../lib/hand-tx.ts";

const toText = (minor: number) => String(Math.abs(minor) / 100);
const toMinor = (text: string) => Math.round(Number(text.replace(/\s/g, "").replace(",", ".")) * 100);

/** The amount of a hand-written row, saved on its own button: it moves a balance, unlike the
 *  labels edited below it. Across currencies a hand-written transfer shows both numbers. */
export function TxHandAmount({ side }: { side: HandSide }) {
  const t = useT();
  const [setAmount, { isLoading }] = useSetTransactionAmountMutation();
  const both = side.other?.hand && side.other.currency !== side.currency ? side.other : null;
  const [value, setValue] = useState(toText(side.amount));
  const [pairValue, setPairValue] = useState(both ? toText(both.amount) : "");
  const pairAmount = both?.amount;

  useEffect(() => {
    setValue(toText(side.amount));
    setPairValue(pairAmount == null ? "" : toText(pairAmount));
  }, [side.id, side.amount, pairAmount]);

  const amount = toMinor(value);
  const pair = both ? toMinor(pairValue) : undefined;
  const valid = amount > 0 && (pair === undefined || pair > 0);
  const changed = amount !== Math.abs(side.amount) || (!!both && pair !== Math.abs(both.amount));

  async function save() {
    try {
      await setAmount({ id: side.id, amount, pair_amount: pair }).unwrap();
      toast.success(t("tx.amountSaved"));
    } catch (e) { toast.error(errText(e)); }
  }

  return (
    <div className="stack" style={{ gap: 6 }}>
      <label className="stack" style={{ gap: 4 }}>
        <span className="label">{t("tx.label.amount")}, {currencySign(side.currency)}</span>
        <input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
      </label>
      {both && (
        <label className="stack" style={{ gap: 4 }}>
          <span className="label">{t("tx.label.pairAmount")}, {currencySign(both.currency)}</span>
          <input inputMode="decimal" value={pairValue} onChange={(e) => setPairValue(e.target.value)} />
        </label>
      )}
      {changed && (
        <button type="button" className="btn" onClick={save} disabled={!valid || isLoading}>{t("tx.amountSave")}</button>
      )}
    </div>
  );
}
