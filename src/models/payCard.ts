/**
 * Pay card (v0.64.0): a card's payment envelope offers to fill in the
 * transaction form with a payment to the card, a Transfer from the account
 * that paid it last. Nothing is saved until the user saves the form. Display
 * only: it changes no budget math.
 */
import type { CardPaymentInfo } from "./budgetMath";
import type { Cents } from "./money";
import type { Month } from "./month";
import type { BudgetData } from "./types";

/**
 * How much Pay card fills in for a card's payment envelope in `month`: all
 * of Available to pay (Saved + Remaining). 0, and no Pay card, unless the
 * month is the current one (the payment is dated today), the card is open
 * and owes something, and the envelope holds money.
 */
export function cardPaymentAmount(
  row: { card: CardPaymentInfo | null; envelopeMoney: Cents },
  month: Month,
  current: Month,
): Cents {
  const { card } = row;
  if (!card || !card.open || month !== current) return 0;
  if (card.owed <= 0 || row.envelopeMoney <= 0) return 0;
  return row.envelopeMoney;
}

/** What Pay card fills in besides the amount. */
export interface CardPaymentDefaults {
  /** The account the payment comes from, or null when there is none to pick. */
  fromAccountId: string | null;
  payee: string;
}

/**
 * Where a payment to `cardAccountId` comes from and its payee: the open
 * budget account on the other side of the card's latest transfer in (newest
 * date, typed or imported) and that side's payee; else the first open budget
 * checking account. With no payee to reuse, "Payment to ⟨card⟩".
 */
export function cardPaymentDefaults(data: BudgetData, cardAccountId: string): CardPaymentDefaults {
  const card = data.accounts.find((a) => a.id === cardAccountId);
  const usable = new Map(
    data.accounts
      .filter((a) => !a.closedAt && a.onBudget && a.id !== cardAccountId)
      .map((a) => [a.id, a]),
  );
  const payments = data.transactions
    .filter((tx) => tx.accountId === cardAccountId && tx.isTransfer && !tx.voided && tx.amount > 0)
    .sort((a, b) => b.date.localeCompare(a.date));
  let from = null;
  for (const payment of payments) {
    from = data.transactions.find(
      (tx) => tx.transferId === payment.transferId && tx.id !== payment.id && !tx.voided,
    );
    if (from && usable.has(from.accountId)) break;
    from = null;
  }
  return {
    fromAccountId:
      from?.accountId ?? [...usable.values()].find((a) => a.type === "checking")?.id ?? null,
    payee: from?.payee.trim() || `Payment to ${card?.name ?? "card"}`,
  };
}
