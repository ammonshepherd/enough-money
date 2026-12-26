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

/** What envelopes have left after an action, shown under its notice (`envelopesLeft`). */
export interface NoticeLeft {
  /** At most three, each with what is left as its row on the Budget page shows it. */
  rows: { id: string; name: string; left: Cents; card: boolean }[];
  /** How many more envelopes there are than `rows` names. */
  more: number;
  /** "November 2026" when the amounts are not the current month's; null otherwise. */
  month: string | null;
}

/**
 * What the envelopes an action touched have left after it (v0.72.1), or null
 * when it touched none. `data` is the budget after the action and the amounts
 * are what the Budget page shows for `month`: Remaining, or a card's payment
 * envelope's Available to pay. An envelope no longer in the budget is left out.
 */
export function envelopesLeft(
  data: BudgetData,
  month: Month,
  envelopeIds: readonly string[],
  current: Month = currentMonth(),
): NoticeLeft | null {
  const all = buildBudgetMonth(data, month).groups.flatMap((g) => g.envelopes);
  const touched = [...new Set(envelopeIds)].flatMap((id) => all.find((r) => r.id === id) ?? []);
  if (touched.length === 0) return null;
  const rows = touched.slice(0, MAX_LEFT).map((row) => ({
    id: row.id,
    name: row.name,
    left: envelopeLeft(row),
    card: row.card !== null,
  }));
  return {
    rows,
    more: touched.length - rows.length,
    month: month === current ? null : formatMonth(month),
  };
}

/**
 * A notice as a screen reader says it: "−$45.20 from Groceries. Groceries
 * $154.80 remaining", with the words the Budget page's rows use.
 */
export function spokenNotice(text: string, left: NoticeLeft | null): string {
  if (!left) return text;
  return [
    text,
    ...(left.month ? [left.month] : []),
    ...left.rows.map(
      (r) => `${r.name} ${formatCents(r.left)} ${r.card ? "available to pay" : "remaining"}`,
    ),
    ...(left.more > 0 ? [moreEnvelopes(left.more)] : []),
  ].join(". ");
}

/** "and 2 more envelopes". */
export const moreEnvelopes = (count: number): string => `and ${countOf(count, "more envelope")}`;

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
 * `envelopesLeft` after a change to several transactions at once: `envelopeId`
 * (the one they were put in, if any), then those they were in before. Null
 * when the transactions span months, since no one month's amount fits then.
 */
export function batchEnvelopesLeft(
  data: BudgetData,
  before: readonly Pick<Transaction, "date" | "allocations">[],
  envelopeId?: string,
): NoticeLeft | null {
  const months = new Set(before.map((tx) => monthOf(tx.date)));
  const [month] = months;
  if (!month || months.size > 1) return null;
  const ids = before.flatMap((tx) => tx.allocations.map((a) => a.envelopeId));
  return envelopesLeft(data, month, envelopeId ? [envelopeId, ...ids] : ids);
}
