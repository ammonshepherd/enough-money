/**
 * The notice that briefly says what an action did ("Transaction saved"),
 * shown over everything at the top of the screen (v0.65.0). Display only.
 */

import { buildBudgetMonth, envelopeLeft } from "./budgetMath";
import type { TransactionInput } from "./dataStore";
import { formatCents, formatSignedCents, type Cents } from "./money";
import { currentMonth, formatMonth, monthOf, type Month } from "./month";
import type { TransferInput } from "./transfers";
import type { Account, BudgetData, Envelope, Transaction } from "./types";

/** How long a notice stays, in milliseconds (it fades out over its last 300). */
export const NOTICE_MS = 2500;
/** How long it stays when it also says what envelopes have left: there is more to read. */
export const NOTICE_WITH_LEFT_MS = 4000;
/** At most this many envelopes are named with what they have left. */
const MAX_LEFT = 3;

/** "1 row", "3 rows"; `plural` for words that do not just add an s. */
export function countOf(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/**
 * A notice's text: trimmed, one line, and at most 80 characters (a long
 * name is cut with an ellipsis), so it stays brief.
 */
export function noticeText(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= 80 ? line : `${line.slice(0, 79).trimEnd()}…`;
}

/**
 * After changing an envelope's Assigned by `change` cents: "$50.00 assigned
 * to Groceries", or, taken back, "$20.00 back to Available to Assign".
 */
export function assignedNotice(envelope: string, change: Cents): string {
  return change >= 0
    ? `${formatCents(change)} assigned to ${envelope}`
    : `${formatCents(-change)} back to Available to Assign`;
}

/** What a transaction's notice needs to name its account and envelopes. */
export interface NoticeNames {
  accounts: readonly Pick<Account, "id" | "name" | "type" | "onBudget">[];
  envelopes: readonly Pick<Envelope, "id" | "name">[];
}

/**
 * After saving a transaction: its signed amount and where it went, e.g.
 * "−$45.20 from Groceries", "+$25.00 refund to Groceries", "+$2,000.00
 * income", "−$80.00 split across 3 envelopes", "−$12.34 from Checking, to
 * review", "−$300.00 put on Rewards Visa debt", "+$20.00 credit on Rewards
 * Visa". `updated`: an edit, so it starts "Updated: ".
 */
export function transactionNotice(
  input: TransactionInput,
  names: NoticeNames,
  updated: boolean,
): string {
  const amount = formatSignedCents(input.amount);
  const account = names.accounts.find((a) => a.id === input.accountId);
  const accountName = account?.name ?? "the account";
  const envelopeName = (id: string) =>
    names.envelopes.find((e) => e.id === id)?.name ?? "an envelope";
  const inflow = input.amount > 0;
  const lines = input.allocations;
  let where: string;
  if (account && !account.onBudget) where = `in ${accountName}`;
  else if (input.isIncome) where = "income";
  else if (input.onCardDebt) where = `put on ${accountName} debt`;
  else if (lines.length > 1)
    where = `${inflow ? "refund " : ""}split across ${countOf(lines.length, "envelope")}`;
  else if (lines[0])
    where = inflow
      ? `refund to ${envelopeName(lines[0].envelopeId)}`
      : `from ${envelopeName(lines[0].envelopeId)}`;
  else if (inflow && account?.type === "credit_card") where = `credit on ${accountName}`;
  else where = `${inflow ? "to" : "from"} ${accountName}, to review`;
  return `${updated ? "Updated: " : ""}${amount} ${where}`;
}

/**
 * After saving a transfer: "$200.00 moved from Checking to Savings", or to a
 * card, "$200.00 paid to Rewards Visa from Checking". `updated` as above.
 */
export function transferNotice(input: TransferInput, names: NoticeNames, updated: boolean): string {
  const [a, b] = input.sides;
  const [from, to] = a.amount < 0 ? [a, b] : [b, a];
  const name = (id: string) => names.accounts.find((x) => x.id === id)?.name ?? "an account";
  const toCard = names.accounts.find((x) => x.id === to.accountId)?.type === "credit_card";
  const amount = formatCents(Math.abs(from.amount));
  const text = toCard
    ? `${amount} paid to ${name(to.accountId)} from ${name(from.accountId)}`
    : `${amount} moved from ${name(from.accountId)} to ${name(to.accountId)}`;
  return `${updated ? "Updated: " : ""}${text}`;
}

/** After deleting a transaction: "Deleted −$45.20, Corner shop" (a transfer: "Deleted transfer of $200.00"). */
export function deletedNotice(tx: {
  amount: Cents;
  payee: string;
  transferId: string | null;
}): string {
  if (tx.transferId) return `Deleted transfer of ${formatCents(Math.abs(tx.amount))}`;
  const payee = tx.payee.trim();
  return `Deleted ${formatSignedCents(tx.amount)}${payee ? `, ${payee}` : ""}`;
}

/**
 * What the envelopes an action touched have left after it (v0.72.1), one
 * line each: "$154.80 left in Groceries", or for a card's payment envelope
 * "$300.00 available to pay Rewards Visa". `data` is the budget after the
 * action and the amounts are what the Budget page shows for `month`, which
 * is named unless it is the current one. Past three envelopes the rest are
 * only counted; an envelope no longer in the budget is left out.
 */
export function leftLines(
  data: BudgetData,
  month: Month,
  envelopeIds: readonly string[],
  current: Month = currentMonth(),
): string[] {
  const rows = buildBudgetMonth(data, month).groups.flatMap((g) => g.envelopes);
  const touched = [...new Set(envelopeIds)].flatMap((id) => rows.find((r) => r.id === id) ?? []);
  const when = month === current ? "" : ` for ${formatMonth(month)}`;
  const lines = touched.slice(0, MAX_LEFT).map((row) => {
    const left = formatCents(envelopeLeft(row));
    const card = data.accounts.find((a) => a.id === row.card?.accountId);
    return card
      ? `${left} available to pay ${card.name}${when}`
      : `${left} left in ${row.name}${when}`;
  });
  const more = touched.length - lines.length;
  return more > 0 ? [...lines, `and ${countOf(more, "more envelope")}`] : lines;
}

/** The payment envelopes of the credit cards a transfer pays or takes cash from. */
export function transferEnvelopes(
  input: TransferInput,
  envelopes: readonly Pick<Envelope, "id" | "cardAccountId">[],
): string[] {
  const accounts = input.sides.map((side) => side.accountId);
  return envelopes
    .filter((e) => e.cardAccountId && accounts.includes(e.cardAccountId))
    .map((e) => e.id);
}

/**
 * `leftLines` after a change to several transactions at once: `envelopeId`
 * (the one they were put in, if any), then those they were in before. Empty
 * when the transactions span months, since no one month's amount fits then.
 */
export function batchLeftLines(
  data: BudgetData,
  before: readonly Pick<Transaction, "date" | "allocations">[],
  envelopeId?: string,
): string[] {
  const months = new Set(before.map((tx) => monthOf(tx.date)));
  const [month] = months;
  if (!month || months.size > 1) return [];
  const ids = before.flatMap((tx) => tx.allocations.map((a) => a.envelopeId));
  return leftLines(data, month, envelopeId ? [envelopeId, ...ids] : ids);
}
