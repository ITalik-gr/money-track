/**
 * Errors of the hand-written operation routes: the manual transfer and the delete (§CASH-BAL).
 *
 * Spread into `S` in `i18n.ts`, so `st()` and the key type still have exactly one source. Split out
 * for the same reason as `i18n-judge.ts`: `i18n.ts` sits at its C3 ceiling.
 */
export const TX_WRITES = {
  errTransferAccounts: {
    uk: "Оберіть два РІЗНІ свої рахунки.",
    en: "Pick two DIFFERENT accounts of your own.",
  },
  errTransferAmount: { uk: "Сума переказу має бути більшою за нуль.", en: "The transfer amount must be greater than zero." },
  errTransferToAmount: {
    uk: "Рахунки в різних валютах — вкажіть, скільки саме надійшло на другий рахунок.",
    en: "The accounts use different currencies — state how much actually arrived on the second one.",
  },
  errTxDeleteBank: {
    uk: "Цю операцію надіслав банк — її не видалити: наступна виписка поверне її знову. Можна позначити її переказом або змінити категорію.",
    en: "This operation came from the bank and cannot be deleted — the next statement would bring it back. Mark it as a transfer or change its category instead.",
  },
  errTxAmountBank: {
    uk: "Суму цієї операції повідомив банк — вручну її не змінити.",
    en: "The bank stated this amount — it cannot be changed by hand.",
  },
  errTxAmountValue: { uk: "Сума має бути більшою за нуль.", en: "The amount must be greater than zero." },
  errTxAmountPair: {
    uk: "Другу сторону переказу повідомив банк — суми мають збігатися, тому цю не змінити.",
    en: "The bank stated the other side of this transfer — the two must match, so this one cannot be changed.",
  },
  errTxAmountReimb: {
    uk: "Операція бере участь у компенсації — спершу зніміть звʼязок компенсації, потім змінюйте суму.",
    en: "This operation is part of a compensation — remove that link first, then change the amount.",
  },
  errTxAmountSplit: {
    uk: "Операцію розділено на категорії — спершу приберіть поділ, потім змінюйте суму.",
    en: "This operation is split into categories — remove the split first, then change the amount.",
  },
  errTxDeleteReimb: {
    uk: "Операція бере участь у компенсації — спершу зніміть звʼязок компенсації, потім видаляйте.",
    en: "This operation is part of a compensation — remove that link first, then delete it.",
  },
} as const;
