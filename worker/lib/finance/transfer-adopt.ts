/**
 * §XFER-ADOPT — a manual transfer to or from a bank card, followed (or preceded) by the bank's own
 * row for the same money, is ONE movement.
 *
 * «Cash → card, 2 000» typed by hand writes a leg on the card; then monobank sends the real
 * arrival, and the card showed 4 000 coming in. The hand leg on that account is a placeholder:
 * when the statement shows the money, the bank row replaces it inside the same pair.
 *
 * A false match would hide a real purchase or a real income, so an equal amount is not enough: the
 * bank row must also look like money moving (MCC, the bank's wording, or already marked a
 * transfer). A pair left unmatched is visible and fixable; a swallowed purchase is neither.
 */
import type { AppDb } from "../platform/db-shim.ts";
import * as manual from "../../repo/manual-tx.ts";
import { descriptionIsTransfer } from "./transfers.ts";

/** The person types the day they remember, and a terminal deposit can post late. */
const WINDOW_S = 3 * 86400;
/** Money transfer, cash disbursement and account funding codes. */
const MOVEMENT_MCC = new Set([4829, 6010, 6011, 6012, 6050, 6051, 6536, 6538, 6540]);
const MOVEMENT_WORDS = /готівк|банкомат|термінал|поповненн|переказ|\bcash\b|\batm\b|transfer|top.?up|deposit/i;

function looksLikeMovement(c: manual.AdoptCandidate): boolean {
  if (c.is_transfer || (c.mcc != null && MOVEMENT_MCC.has(c.mcc))) return true;
  return MOVEMENT_WORDS.test(c.description ?? "") || descriptionIsTransfer(c.description);
}

/** Returns hand leg id → the bank row that replaced it. */
export async function adoptManualLegs(db: AppDb): Promise<Map<string, string>> {
  const adopted = new Map<string, string>();
  const taken = new Set<string>();
  for (const c of await manual.adoptCandidates(db, WINDOW_S)) {
    if (adopted.has(c.manual_id) || taken.has(c.bank_id) || !looksLikeMovement(c)) continue;
    await manual.adoptLeg(db, c);
    adopted.set(c.manual_id, c.bank_id);
    taken.add(c.bank_id);
  }
  return adopted;
}
