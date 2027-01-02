/**
 * All envelope-budget math lives here. Pages and controllers call these
 * functions; they never recompute budget numbers themselves.
 *
 * Every amount is integer cents (see ./money.ts). Inputs named `spent` or
 * `uncategorizedSpent` are positive magnitudes of money going out; use
 * `spentFromAmounts` to turn signed transaction amounts into one.
 */
import { goalDateFor } from "./goals";
import { cardGroupId, orderedGroups } from "./groupOrder";
import { assertCents, type Cents } from "./money";
import { addMonths, currentMonth, isMonth, monthOf, type Month } from "./month";
import type { Allocation, BudgetData, Envelope, GoalDetails, IsoDate, Transaction } from "./types";

export { isMonth, type Month };

/** What the user did with one envelope in one month. */
export interface EnvelopeMonthInput {
  month: Month;
  /** Money assigned from Available to Assign this month. */
  assigned: Cents;
  /**
   * Money moved from this envelope's Saved into Remaining this month, less
   * what was moved the other way. Below $0.00 (v0.73.0): more was moved into
   * Saved than released.
   */
  released: Cents;
  /** Money spent from the envelope this month, net of refunds (positive = spent). */
  spent: Cents;
}

/** The numbers shown for one envelope in one month. */
export interface EnvelopeMonth {
  month: Month;
  assigned: Cents;
  released: Cents;
  /** Net of refunds: what Remaining is computed from. */
  spent: Cents;
  /**
   * Spent as the Budget page shows it: net of refunds, never below zero
   * (refunds first cancel out the month's spending).
   */
  outflow: Cents;
  /**
   * Refunds beyond the month's spending, shown as "Refunded" (0 otherwise).
   * Assigned + Released + refunded − outflow = Remaining, like the real math.
   */
  refunded: Cents;
  /** Saved(M): the reserve carried in from earlier months, before releases. */
  savedAtStart: Cents;
  /**
   * The reserve still held this month: Saved(M) − Released(M). Negative only
   * if an earlier month lost money after this month's release (the checks
   * use laterReserve to prevent it since v0.40.1); shown
   * as-is (like `shortfall`) rather than thrown, so the page still renders.
   */
  saved: Cents;
  /** Remaining(M) = Assigned + Released − Spent. */
  remaining: Cents;
  /**
   * How far Remaining fell below zero (0 when it did not). Envelopes must
   * never go negative; a value here means a spend was recorded without the
   * shortfall being covered, and the UI should ask the user to cover it.
   */
  shortfall: Cents;
  /** Envelope money = Saved + Remaining. */
  envelopeMoney: Cents;
  /** Saved(M+1) = Saved(M) − Released(M) + Remaining(M). */
  savedNext: Cents;
}

/**
 * Computes one envelope month from the reserve carried in.
 *
 * Remaining is not clamped at zero: hiding an overspend would make the money
 * disappear from the books and break the Available to Assign identity.
 * Instead the overspend is reported as `shortfall` so it can be covered.
 */
export function computeEnvelopeMonth(
  input: EnvelopeMonthInput,
  savedAtStart: Cents,
): EnvelopeMonth {
  const { month, assigned, released, spent } = input;
  assertCents(assigned, "assigned");
  assertCents(released, "released");
  assertCents(spent, "spent");
  assertCents(savedAtStart, "savedAtStart");

  const remaining = assigned + released - spent;
  const saved = savedAtStart - released;
  return {
    month,
    assigned,
    released,
    spent,
    outflow: Math.max(0, spent),
    refunded: Math.max(0, -spent),
    savedAtStart,
    saved,
    remaining,
    shortfall: Math.max(0, -remaining),
    envelopeMoney: saved + remaining,
    savedNext: saved + remaining,
  };
}

/**
 * Runs an envelope forward month by month so Saved accumulates.
 * Months with no activity can be left out: they would change nothing.
 * Input order does not matter; the result is sorted by month.
 */
export function computeEnvelopeHistory(inputs: readonly EnvelopeMonthInput[]): EnvelopeMonth[] {
  const sorted = inputs.toSorted((a, b) => a.month.localeCompare(b.month));
  const result: EnvelopeMonth[] = [];
  let saved = 0;
  for (const input of sorted) {
    if (!isMonth(input.month)) {
      throw new RangeError(`"${input.month}" is not a YYYY-MM month`);
    }
    if (result.at(-1)?.month === input.month) {
      throw new RangeError(`${input.month} appears more than once`);
    }
    const month = computeEnvelopeMonth(input, saved);
    result.push(month);
    saved = month.savedNext;
  }
  return result;
}

/**
 * The envelope as of `month`: its own row if it has one, otherwise an empty
 * month that carries the latest earlier Saved forward.
 */
export function envelopeAsOf(history: readonly EnvelopeMonth[], month: Month): EnvelopeMonth {
  let savedAtStart = 0;
  for (const row of history) {
    if (row.month === month) return row;
    if (row.month > month) break;
    savedAtStart = row.savedNext;
  }
  return computeEnvelopeMonth({ month, assigned: 0, released: 0, spent: 0 }, savedAtStart);
}

/** A later month's reserve that money left in an earlier month carries (see laterReserve). */
export interface LaterReserve {
  /** The later month whose reserve is smallest. */
  month: Month;
  /** Its Saved after releases: Saved(K) − Released(K). */
  saved: Cents;
}

/**
 * The smallest reserve of any month after `month`: how much less this month
 * can leave over before a later month would have released Saved it no
 * longer has. Saved is not stored: every later month's Saved is built from
 * what this month leaves, so spending, moving or taking back $X here lowers
 * every later Saved by $X. Null when no later month has a record or
 * spending (nothing later depends on this month yet).
 */
export function laterReserve(history: readonly EnvelopeMonth[], month: Month): LaterReserve | null {
  let lowest: LaterReserve | null = null;
  for (const row of history) {
    if (row.month <= month) continue;
    if (!lowest || row.saved < lowest.saved) lowest = { month: row.month, saved: row.saved };
  }
  return lowest;
}

/** Releasing less from Saved in one later month (see releaseCutsFor). */
export interface ReleaseCut {
  month: Month;
  /** How much less that month releases (positive). */
  amount: Cents;
}

/** A later month that would have released Saved it no longer has. */
export interface LaterShort {
  month: Month;
  /** How far below $0.00 its Saved would go. */
  short: Cents;
  /** How much of it that month can give back: released from Saved and still unspent. */
  canGive: Cents;
}

/**
 * The later months left short when `amount` more leaves `month`. Spending $X
 * in `month` lowers every later month's Saved by $X, so a month whose Saved
 * after releases is below $X is short of the difference.
 */
export function laterShorts(
  history: readonly EnvelopeMonth[],
  month: Month,
  amount: Cents,
): LaterShort[] {
  return shortMonths(
    history
      .filter((row) => row.month > month)
      .map((row) => ({ row, short: amount - Math.max(0, row.saved) })),
  );
}

/** Only the months that are short, with what each can give back. */
const shortMonths = (months: readonly { row: EnvelopeMonth; short: Cents }[]): LaterShort[] =>
  months
    .filter((m) => m.short > 0)
    .map(({ row, short }) => ({
      month: row.month,
      short,
      canGive: Math.max(0, Math.min(row.released, row.remaining)),
    }));

/**
 * The most later months can give toward `stillShort` by releasing less from
 * Saved (v0.41.0; part of a shortfall since v0.78.0). Their Saved then stays
 * at $0.00 and their Remaining drops by the same. Money added to the short
 * month helps it and every later month, so what must come from elsewhere is
 * the largest need none of them can meet: `ownShort`, which the short month
 * itself lacks once its Saved is released, or what a later month has spent.
 */
function laterMonthsGive(later: readonly LaterShort[], ownShort: Cents, stillShort: Cents): Cents {
  return stillShort - Math.max(ownShort, 0, ...later.map((m) => m.short - m.canGive));
}

/**
 * How much less each later month releases when together they give `amount`
 * (at most `laterGives`) of a shortfall and the rest of it comes from
 * elsewhere: only what that rest still leaves each of them short.
 */
export function releaseCutsFor(
  { later, stillShort }: Pick<TransactionShortfall, "later" | "stillShort">,
  amount: Cents,
): ReleaseCut[] {
  return later
    .map((m) => ({ month: m.month, amount: m.short - (stillShort - amount) }))
    .filter((cut) => cut.amount > 0);
}

/** Totals needed for Available to Assign, each counted through the end of a month. */
export interface AvailableToAssignInput {
  /** Opening balances of all budget accounts. */
  openingBalances: Cents;
  /** Income received through the end of the month. */
  income: Cents;
  /** Everything assigned to envelopes through the end of the month. */
  assigned: Cents;
}

/**
 * Available to Assign(M) = opening balances + income − all Assigned,
 * each through the end of M.
 * Releasing Saved does not appear here: that money stays in its envelope.
 */
export function availableToAssign(input: AvailableToAssignInput): Cents {
  assertCents(input.openingBalances, "openingBalances");
  assertCents(input.income, "income");
  assertCents(input.assigned, "assigned");
  return input.openingBalances + input.income - input.assigned;
}

/** Over Assigned = max(0, −Available to Assign). */
export function overAssigned(available: Cents): Cents {
  return Math.max(0, -available);
}

/** Assigning is blocked when Available to Assign is insufficient. */
export function canAssign(available: Cents, amount: Cents): boolean {
  assertCents(amount, "amount");
  return amount <= available;
}

/**
 * Converts signed transaction amounts (outflow negative, refunds positive)
 * into a Spent figure (positive = money went out).
 */
export function spentFromAmounts(amounts: readonly Cents[]): Cents {
  let total = 0;
  for (const amount of amounts) {
    assertCents(amount, "amount");
    total += amount;
  }
  return total === 0 ? 0 : -total;
}

/** What it would take to record more spending in an envelope this month. */
export interface SpendCheck {
  /** Remaining after the spend, before any cover. */
  remainingAfter: Cents;
  /** How much must be covered to keep Remaining at or above zero. */
  shortfall: Cents;
  /** Step 1 of the cover prompt: the part this envelope's Saved can cover. */
  fromSaved: Cents;
  /** Left for step 2 (another envelope) or step 3 (Available to Assign). */
  stillShort: Cents;
  /**
   * Set when a later month already released Saved that this month's
   * leftover carries, and that is why more must be covered: the cover then
   * keeps that month's Saved at $0.00 or more.
   */
  heldBy: Month | null;
}

/**
 * Checks a new spend before it is categorized. When `shortfall` is above
 * zero the UI prompts to cover it: all of it from Available to Assign when
 * that has enough; otherwise first from this envelope's Saved
 * (`fromSaved`), then from another envelope or Available to Assign
 * (`stillShort`).
 *
 * `later` is the envelope's laterReserve for the month. Spending here lowers
 * every later month's Saved by the same amount, so a later month that
 * already released its Saved needs this month to keep enough over. Releasing
 * this month's Saved does not help that (it only moves money within the
 * envelope), so that part is always in `stillShort`.
 */
export function checkSpend(
  current: EnvelopeMonth,
  additionalSpent: Cents,
  later: LaterReserve | null = null,
): SpendCheck {
  assertCents(additionalSpent, "additionalSpent");
  const remainingAfter = current.remaining - additionalSpent;
  const ownShort = Math.max(0, -remainingAfter);
  const fromSaved = Math.min(ownShort, Math.max(0, current.saved));
  const laterShort = later ? Math.max(0, additionalSpent - Math.max(0, later.saved)) : 0;
  const stillShort = Math.max(ownShort - fromSaved, laterShort);
  return {
    remainingAfter,
    shortfall: fromSaved + stillShort,
    fromSaved,
    stillShort,
    heldBy: laterShort > ownShort - fromSaved ? later!.month : null,
  };
}

// ---------------------------------------------------------------------------
// Household-level math: turns loaded BudgetData into the numbers pages show.
// ---------------------------------------------------------------------------

/**
 * Account balance = opening balance + every non-voided transaction. Never stored.
 * `only` narrows the transactions counted: those dated through a day (today's
 * balance leaves out future-dated ones), those dated before a day (the
 * balance at the start of that day), or only those marked reconciled
 * (what the bank should show once everything it has is ticked off).
 */
export function accountBalance(
  accountId: string,
  data: Pick<BudgetData, "accounts" | "transactions">,
  only: { through?: IsoDate; before?: IsoDate; reconciled?: boolean } = {},
): Cents {
  const account = data.accounts.find((a) => a.id === accountId);
  if (!account) throw new RangeError(`Unknown account ${accountId}`);
  let balance = account.openingBalance;
  for (const tx of data.transactions) {
    if (tx.accountId !== accountId || tx.voided) continue;
    if (only.through !== undefined && tx.date > only.through) continue;
    if (only.before !== undefined && tx.date >= only.before) continue;
    if (only.reconciled && !tx.reconciled) continue;
    balance += tx.amount;
  }
  return balance;
}

/** Transactions that move budget money: non-voided, in an on-budget account. */
function budgetTransactions(data: BudgetData): Transaction[] {
  const onBudget = new Set(data.accounts.filter((a) => a.onBudget).map((a) => a.id));
  return data.transactions.filter((tx) => !tx.voided && onBudget.has(tx.accountId));
}

/**
 * Credit cards with a payment envelope: card account id → envelope id.
 * Only these get card math; a card without one counts like any account.
 */
function cardPaymentEnvelopes(data: Pick<BudgetData, "accounts" | "envelopes">) {
  const cards = new Set(
    data.accounts.filter((a) => a.type === "credit_card" && a.onBudget).map((a) => a.id),
  );
  const result = new Map<string, string>();
  for (const envelope of data.envelopes) {
    if (envelope.cardAccountId && cards.has(envelope.cardAccountId)) {
      result.set(envelope.cardAccountId, envelope.id);
    }
  }
  return result;
}

/** Envelope histories, built once and passed to callers that need many months. */
interface Ledger {
  histories: Map<string, EnvelopeMonth[]>;
}

/** Each envelope's month-by-month history, built from stored months and spending. */
export function envelopeHistories(data: BudgetData): Map<string, EnvelopeMonth[]> {
  return ledgerFor(data).histories;
}

/**
 * Builds every envelope's history. A card's payment envelope P moves with the
 * card's settled activity: a card purchase in an envelope puts that money
 * into P, a transfer out of the card (cash advance) puts money into P, and a
 * payment (a transfer into the card) takes money out. As a Spent figure that
 * is Spent_P += amount. A card purchase still to review, and a card credit
 * (any other inflow: a refund, cashback), touch neither P nor Available to
 * Assign: they only change what is owed.
 */
function ledgerFor(data: BudgetData): Ledger {
  const inputs = new Map<string, Map<Month, EnvelopeMonthInput>>();
  const row = (envelopeId: string, month: Month) => {
    let months = inputs.get(envelopeId);
    if (!months) inputs.set(envelopeId, (months = new Map()));
    let input = months.get(month);
    if (!input) months.set(month, (input = { month, assigned: 0, released: 0, spent: 0 }));
    return input;
  };

  for (const record of data.envelopeMonths) {
    const input = row(record.envelopeId, record.month);
    input.assigned += record.assigned;
    input.released += record.released;
  }
  const cards = cardPaymentEnvelopes(data);
  for (const tx of budgetTransactions(data)) {
    const month = monthOf(tx.date);
    for (const allocation of tx.allocations) {
      row(allocation.envelopeId, month).spent -= allocation.amount;
    }
    const payment = cards.get(tx.accountId);
    const settled = tx.isTransfer || (tx.amount < 0 && tx.allocations.length > 0);
    if (payment && settled) row(payment, month).spent += tx.amount;
  }

  const histories = new Map<string, EnvelopeMonth[]>();
  for (const envelope of data.envelopes) {
    histories.set(
      envelope.id,
      computeEnvelopeHistory([...(inputs.get(envelope.id)?.values() ?? [])]),
    );
  }
  return { histories };
}

/** What came into a card beyond what went out (display only). */
export interface CardExtraPaid {
  /** Extra paid in the month. */
  month: Cents;
  /** Extra paid from January of the month's year through the month. */
  yearToDate: Cents;
}

/**
 * Extra paid on a card: in each month, everything that came into the card
 * (payments, refunds, card credits) beyond everything that went out
 * (purchases, cash advances), so what paid down the debt; never below $0.00.
 * A month that went out more than came in is $0.00, not a negative carried
 * on. The year to date adds up the months from January. Display only.
 */
export function cardExtraPaid(
  data: BudgetData,
  cardAccountId: string,
  month: Month,
): CardExtraPaid {
  const result = { month: 0, yearToDate: 0 };
  if (!cardPaymentEnvelopes(data).has(cardAccountId)) return result;

  const year = month.slice(0, 4);
  const net = new Map<Month, Cents>();
  for (const tx of budgetTransactions(data)) {
    const txMonth = monthOf(tx.date);
    if (tx.accountId !== cardAccountId || txMonth > month || !txMonth.startsWith(year)) continue;
    net.set(txMonth, (net.get(txMonth) ?? 0) + tx.amount);
  }
  for (const [txMonth, amount] of net) {
    const extra = Math.max(0, amount);
    if (txMonth === month) result.month = extra;
    result.yearToDate += extra;
  }
  return result;
}

/**
 * A transaction waiting for review: it counts toward nothing until it is
 * given an envelope, marked Income or made a transfer. On a credit card only
 * purchases wait; a card's other inflows are card credits (see isCardCredit).
 * A card purchase put on card debt is decided too (it still counts toward
 * nothing but what the card owes).
 */
export function isToReview(tx: Transaction, onCard: boolean): boolean {
  return (
    !tx.voided &&
    !tx.isTransfer &&
    !tx.isIncome &&
    !tx.onCardDebt &&
    tx.allocations.length === 0 &&
    (!onCard || tx.amount < 0)
  );
}

/** A card credit: an inflow on a credit card that is not a payment. It only lowers what is owed. */
export function isCardCredit(tx: Transaction, onCard: boolean): boolean {
  return onCard && tx.amount > 0 && !tx.isTransfer;
}

/** Transactions to review, with the money in and out they hold back. */
export function transactionsToReview(data: BudgetData, accountId: string | null = null) {
  const cards = new Set(data.accounts.filter((a) => a.type === "credit_card").map((a) => a.id));
  const list = budgetTransactions(data).filter(
    (tx) =>
      (accountId === null || tx.accountId === accountId) && isToReview(tx, cards.has(tx.accountId)),
  );
  return {
    list,
    count: list.length,
    inflow: list.reduce((sum, tx) => sum + Math.max(0, tx.amount), 0),
    outflow: list.reduce((sum, tx) => sum - Math.min(0, tx.amount), 0),
  };
}

/**
 * Available to Assign for a month, from loaded data:
 * opening balances + income (inflows marked Income) − everything assigned,
 * each through the end of M. Transactions still to review (Uncategorized
 * inflows and outflows) count toward nothing until they are decided.
 * Transfers count as neither. Accounts count from their opening month.
 *
 * Credit cards (with a payment envelope): the opening balance (what was
 * owed) is left out; it shows as Uncovered on the payment envelope instead.
 *
 * Equivalently: non-card budget balances − all envelope money − non-card
 * inflows to review + non-card outflows to review.
 */
export function availableToAssignFor(data: BudgetData, month: Month): Cents {
  const cards = cardPaymentEnvelopes(data);
  let openingBalances = 0;
  for (const account of data.accounts) {
    if (account.onBudget && !cards.has(account.id) && monthOf(account.openingDate) <= month) {
      openingBalances += account.openingBalance;
    }
  }
  let income = 0;
  for (const tx of budgetTransactions(data)) {
    if (tx.isIncome && !cards.has(tx.accountId) && monthOf(tx.date) <= month) income += tx.amount;
  }
  let assigned = 0;
  for (const record of data.envelopeMonths) {
    if (record.month <= month) assigned += record.assigned;
  }
  return availableToAssign({ openingBalances, income, assigned });
}

/** Income counted in `month` alone (see availableToAssignFor). */
function incomeIn(data: BudgetData, month: Month): Cents {
  const cards = cardPaymentEnvelopes(data);
  let income = 0;
  for (const tx of budgetTransactions(data)) {
    if (tx.isIncome && !cards.has(tx.accountId) && monthOf(tx.date) === month) income += tx.amount;
  }
  return income;
}

/** The latest month that has any data, or `atLeast` if that is later. */
function lastMonthWithData(data: BudgetData, atLeast: Month): Month {
  let last = atLeast;
  const consider = (month: Month) => {
    if (month > last) last = month;
  };
  data.envelopeMonths.forEach((r) => consider(r.month));
  data.transactions.forEach((tx) => consider(monthOf(tx.date)));
  data.accounts.forEach((a) => consider(monthOf(a.openingDate)));
  return last;
}

/**
 * How much can still be assigned in `month`. Assigning in a month lowers
 * Available to Assign for that month and every later one, so this is the
 * smallest of them (never below zero).
 */
export function assignableIn(data: BudgetData, month: Month): Cents {
  const last = lastMonthWithData(data, month);
  let lowest = availableToAssignFor(data, month);
  for (let m = addMonths(month, 1); m <= last; m = addMonths(m, 1)) {
    lowest = Math.min(lowest, availableToAssignFor(data, m));
  }
  return Math.max(0, lowest);
}

/** What a payment envelope shows about its card at the end of the month. */
export interface CardPaymentInfo {
  accountId: string;
  /** Closed cards' payment envelopes can be deleted; open ones cannot. */
  open: boolean;
  /** −card balance: what is owed (negative when the card is in credit). */
  owed: Cents;
  /** Uncovered = max(0, Owed − envelope money). Display only, like Planned. */
  uncovered: Cents;
  /** Payments beyond the card's charges, this month and this year (see cardExtraPaid). */
  extraPaid: CardExtraPaid;
}

export interface EnvelopeRow extends EnvelopeMonth {
  id: string;
  name: string;
  planned: Cents;
  /**
   * Spent (as shown) is more than Planned. Only a hint about keeping to the
   * plan: unlike `shortfall` it is not overspending and needs no cover.
   */
  overPlan: boolean;
  /** Whether the envelope belongs on this month's page (see envelopeInUse). */
  inUse: boolean;
  /** Set on a credit card's payment envelope. */
  card: CardPaymentInfo | null;
  /** The smallest reserve of a later month (see laterReserve); limits givable. */
  later: LaterReserve | null;
}

/**
 * How much can leave an envelope this month (spent, moved out or taken back)
 * while it stays at $0.00 or more: what is left, but no more than any later
 * month's reserve, so no later month has released Saved it no longer has.
 */
export function givable(row: Pick<EnvelopeRow, "remaining" | "later">): Cents {
  const later = row.later ? Math.max(0, row.later.saved) : Infinity;
  return Math.max(0, Math.min(row.remaining, later));
}

/** A card's balance at the end of `month` (0 before it opened). */
function balanceThrough(accountId: string, data: BudgetData, month: Month): Cents {
  const account = data.accounts.find((a) => a.id === accountId);
  if (!account || monthOf(account.openingDate) > month) return 0;
  let balance = account.openingBalance;
  for (const tx of data.transactions) {
    if (tx.accountId === accountId && !tx.voided && monthOf(tx.date) <= month) {
      balance += tx.amount;
    }
  }
  return balance;
}

export interface GroupRows {
  id: string;
  name: string;
  /** The cards' payment envelopes' group: always first, only those envelopes (groupOrder.ts). */
  cards: boolean;
  envelopes: EnvelopeRow[];
}

/**
 * The month's plan against its Expected income (decided in v0.55.0). Display
 * only, like Planned: it changes no other number, and only stops a Planned
 * from being raised past what is left to plan (see plannedRaiseAllowed).
 */
export interface MonthPlanView {
  /** The income expected this month; null when not set (no limit). */
  expected: Cents | null;
  /** Σ Planned this month, card payment envelopes left out. */
  planned: Cents;
  /** Expected − planned (below zero when over); null when not set. */
  left: Cents | null;
  /** max(0, −left): how far the plan is over the Expected income. */
  over: Cents;
}

/**
 * Left to plan(M) = Expected income(M) − Σ Planned(M), card payment
 * envelopes left out (their purchases are planned in their own envelopes).
 * No carry-over: each month's plan stands alone. Null when not set.
 */
export function planLeft(expected: Cents | null, planned: Cents): Cents | null {
  if (expected === null) return null;
  assertCents(expected, "expected income");
  assertCents(planned, "planned");
  return expected - planned;
}

/** The month's plan (see MonthPlanView). */
export function monthPlanView(expected: Cents | null, planned: Cents): MonthPlanView {
  const left = planLeft(expected, planned);
  return { expected, planned, left, over: left === null ? 0 : Math.max(0, -left) };
}

/**
 * Whether an envelope's Planned may change from `from` to `to`: lowering is
 * always allowed, and so is anything when no Expected income is set or on a
 * card's payment envelope (left out of the plan). Raising may use at most
 * what is left to plan; a plan already over can only come down.
 */
export function plannedRaiseAllowed(
  plan: MonthPlanView,
  from: Cents,
  to: Cents,
  cardPayment = false,
): boolean {
  if (to <= from || cardPayment || plan.left === null) return true;
  return to - from <= plan.left;
}

/** The Expected income stored for `month`, or null. */
export function expectedIncomeFor(data: BudgetData, month: Month): Cents | null {
  return data.monthPlans.find((p) => p.month === month)?.expectedIncome ?? null;
}

/** Amounts offered when setting a month's Expected income (each null when there is none). */
export interface IncomeSuggestions {
  /** Last month's Expected income. */
  lastExpected: Cents | null;
  /** Income received last month (inflows marked Income). */
  lastActual: Cents | null;
  /** The average income received over `averageMonths`, rounded to the cent. */
  average: Cents | null;
  /** The finished months the average covers, oldest first (see finishedMonthsBefore). */
  averageMonths: Month[];
}

/** The first month the budget was used in: income, spending from an envelope, or a stored month. */
function firstUsedMonth(data: BudgetData): Month | null {
  let first: Month | null = null;
  const seen = (month: Month) => {
    if (first === null || month < first) first = month;
  };
  for (const record of data.envelopeMonths) seen(record.month);
  for (const tx of budgetTransactions(data)) {
    if (tx.isIncome || tx.allocations.length > 0) seen(monthOf(tx.date));
  }
  return first;
}

/**
 * The months an average for planning `month` covers, oldest first: the last
 * three before it that are over (decided 2026-12-30), so a month still going
 * on never pulls an average down. Fewer when the budget began later.
 */
export function finishedMonthsBefore(data: BudgetData, month: Month, today: Month): Month[] {
  const first = firstUsedMonth(data);
  if (first === null) return [];
  const end = month < today ? month : today;
  return [3, 2, 1].map((back) => addMonths(end, -back)).filter((m) => m >= first);
}

/** What to offer as `month`'s Expected income, from the months before it. */
export function incomeSuggestions(
  data: BudgetData,
  month: Month,
  today: Month = currentMonth(),
): IncomeSuggestions {
  const previous = addMonths(month, -1);
  const lastActual = incomeIn(data, previous);
  const averageMonths = finishedMonthsBefore(data, month, today);
  const sum = averageMonths.reduce((total, m) => total + incomeIn(data, m), 0);
  return {
    lastExpected: expectedIncomeFor(data, previous),
    lastActual: lastActual > 0 ? lastActual : null,
    average: sum > 0 ? Math.round(sum / averageMonths.length) : null,
    averageMonths,
  };
}

export interface BudgetMonthView {
  month: Month;
  availableToAssign: Cents;
  /** Income received this month (what was marked Income and counted). */
  income: Cents;
  /** Transactions still to review, from any month: they are not in Available to Assign. */
  toReview: { count: number; inflow: Cents; outflow: Cents };
  overAssigned: Cents;
  /** What the Assign action may add this month (see assignableIn). */
  assignable: Cents;
  /** This month's plan against its Expected income. */
  plan: MonthPlanView;
  totals: { planned: Cents; assigned: Cents; spent: Cents; remaining: Cents; saved: Cents };
  /** Every group and envelope; use visibleGroups for what to show. */
  groups: GroupRows[];
  /** Envelopes not in use this month. */
  unusedCount: number;
}

/**
 * Each month shows only the envelopes it uses, so months can have different
 * sets. An envelope is in use in a month when any of these is true:
 * - it has a stored record for the month (planned, assigned, released, or a
 *   plan import, even of $0);
 * - money was spent from it that month;
 * - it holds money (Saved or Remaining is not zero), so money is never hidden;
 * - it has never been used in any month (a new envelope stays visible);
 * - it is the payment envelope of an open credit card.
 */
export function envelopeInUse(
  state: EnvelopeMonth,
  facts: { hasRecordThisMonth: boolean; everUsed: boolean; openCardPayment?: boolean },
): boolean {
  return (
    facts.hasRecordThisMonth ||
    facts.openCardPayment === true ||
    !facts.everUsed ||
    state.spent !== 0 ||
    state.savedAtStart !== 0 ||
    state.saved !== 0 ||
    state.remaining !== 0
  );
}

/**
 * The groups to show: envelopes not in use are left out unless `showAll`.
 * A group stays when it has an envelope to show or has no envelopes yet.
 */
export function visibleGroups(view: BudgetMonthView, showAll: boolean): GroupRows[] {
  if (showAll) return view.groups;
  return view.groups
    .map((group) => ({ ...group, envelopes: group.envelopes.filter((e) => e.inUse) }))
    .filter((group, i) => group.envelopes.length > 0 || view.groups[i]!.envelopes.length === 0);
}

/**
 * What an envelope row shows as left on its right side: Remaining, or for a
 * card's payment envelope what is available to pay (Saved + Remaining).
 */
export function envelopeLeft(row: EnvelopeRow): Cents {
  return row.card ? row.envelopeMoney : row.remaining;
}

/**
 * How much can be moved out of an envelope (to another envelope or back to
 * Available to Assign) by lowering its Assigned: everything left, so
 * Remaining stays at $0.00 or more. Remaining is made of what was assigned,
 * refunded and released from Saved this month, and all of it can be passed
 * on (decided in v0.40.0), even taking Assigned below $0.00, as long as no
 * later month has already released it from Saved (see givable). A card's
 * payment envelope gives nothing: its money is for the card bill.
 */
export function movableFrom(row: EnvelopeRow): Cents {
  if (row.card) return 0;
  return givable(row);
}

/**
 * How much of an envelope's Remaining can be moved into its own Saved
 * without waiting for the month to end (v0.73.0): all of it. The envelope
 * keeps the money, so unlike movableFrom no later month limits it. A card's
 * payment envelope gives nothing: it shows Saved and Remaining as one amount.
 */
export function savableFrom(row: Pick<EnvelopeRow, "remaining" | "card">): Cents {
  return row.card ? 0 : Math.max(0, row.remaining);
}

/**
 * Whether money can be moved between envelopes in `month`: only this month
 * and later, since a move in a past month changes the Saved carried into
 * every month after it.
 */
export function canMoveIn(month: Month, current: Month): boolean {
  return month >= current;
}

/** A group's total left (shown when the group is collapsed): its rows' `envelopeLeft`. */
export function groupLeft(group: GroupRows): Cents {
  return group.envelopes.reduce((sum, row) => sum + envelopeLeft(row), 0);
}

const byPosition = <T extends { position: number; name: string }>(a: T, b: T) =>
  a.position - b.position || a.name.localeCompare(b.name);

/** Everything the Budget page shows for one month. */
export function buildBudgetMonth(data: BudgetData, month: Month): BudgetMonthView {
  const ledger = ledgerFor(data);
  const { histories } = ledger;
  const planned = new Map(
    data.envelopeMonths.filter((r) => r.month === month).map((r) => [r.envelopeId, r.planned]),
  );
  const used = new Set(data.envelopeMonths.map((r) => r.envelopeId));
  for (const tx of data.transactions) tx.allocations.forEach((a) => used.add(a.envelopeId));
  const cards = cardPaymentEnvelopes(data);
  const totals = { planned: 0, assigned: 0, spent: 0, remaining: 0, saved: 0 };
  let plannedForIncome = 0;
  let unusedCount = 0;

  const rowFor = (envelope: Envelope): EnvelopeRow => {
    const history = histories.get(envelope.id) ?? [];
    const state = envelopeAsOf(history, month);
    const cardId = envelope.cardAccountId;
    const card: CardPaymentInfo | null =
      cardId && cards.get(cardId) === envelope.id
        ? (() => {
            // 0 − balance, not −balance: a zero balance must not show as "−0".
            const owed = 0 - balanceThrough(cardId, data, month);
            return {
              accountId: cardId,
              open: !data.accounts.find((a) => a.id === cardId)?.closedAt,
              owed,
              uncovered: Math.max(0, owed - state.envelopeMoney),
              extraPaid: cardExtraPaid(data, cardId, month),
            };
          })()
        : null;
    const inUse = envelopeInUse(state, {
      hasRecordThisMonth: planned.has(envelope.id),
      everUsed: used.has(envelope.id),
      openCardPayment: card?.open === true,
    });
    if (!inUse) unusedCount++;
    const plannedHere = planned.get(envelope.id) ?? 0;
    const row = {
      ...state,
      id: envelope.id,
      name: envelope.name,
      planned: plannedHere,
      overPlan: state.outflow > plannedHere,
      inUse,
      card,
      later: laterReserve(history, month),
    };
    totals.planned += row.planned;
    if (!card) plannedForIncome += row.planned;
    totals.assigned += row.assigned;
    // A payment envelope's "Spent" is card purchases moving in, not spending.
    if (!card) totals.spent += row.outflow;
    totals.remaining += row.remaining;
    totals.saved += row.saved;
    return row;
  };

  const cardGroup = cardGroupId(data);
  const groups = orderedGroups(data).map((group) => ({
    id: group.id,
    name: group.name,
    cards: group.id === cardGroup,
    envelopes: data.envelopes
      .filter((e) => e.groupId === group.id)
      .sort(byPosition)
      .map(rowFor),
  }));

  const available = availableToAssignFor(data, month);
  const { count, inflow, outflow } = transactionsToReview(data);
  return {
    month,
    availableToAssign: available,
    income: incomeIn(data, month),
    toReview: { count, inflow, outflow },
    overAssigned: overAssigned(available),
    assignable: assignableIn(data, month),
    plan: monthPlanView(expectedIncomeFor(data, month), plannedForIncome),
    totals,
    groups,
    unusedCount,
  };
}

/** A transaction about to be saved, as the shortfall check needs it. */
export interface PendingTransaction {
  /** Set when editing, so the old version is not counted twice. */
  id?: string;
  accountId: string;
  date: string;
  amount: Cents;
  /** One line per envelope (several = a split); empty = Uncategorized. */
  allocations: readonly Allocation[];
  isTransfer: boolean;
  isIncome: boolean;
  /** Put on card debt (see Transaction.onCardDebt); omitted = false. */
  onCardDebt?: boolean;
}

/** An envelope a transaction would overdraw, in which month, and by how much. */
export interface TransactionShortfall extends SpendCheck {
  envelopeId: string;
  month: Month;
  /** The later months left short (empty when none is). */
  later: LaterShort[];
  /** The most those months can give toward stillShort (see laterMonthsGive). */
  laterGives: Cents;
}

/**
 * Checks whether saving transactions would push envelopes' Remaining below
 * zero in each transaction's month, and returns every such envelope's check,
 * in the order of the transactions and their lines (empty when nothing would
 * go negative). Only taking money out can overdraw:
 * - spending in an envelope (each line of a split) draws on that envelope;
 * - a card payment (a Transfer into the card) draws on its payment envelope.
 * A refund in an envelope only adds to it, and a card credit touches no envelope.
 * Money an edit takes back from an envelope is takenBackShortfalls' part.
 */
export function transactionShortfalls(
  data: BudgetData,
  pending: readonly PendingTransaction[],
): TransactionShortfall[] {
  const ids = new Set(pending.map((p) => p.id));
  const without = { ...data, transactions: data.transactions.filter((tx) => !ids.has(tx.id)) };
  const histories = envelopeHistories(without);
  const payments = cardPaymentEnvelopes(data);
  const shortfalls: TransactionShortfall[] = [];
  const check = (envelopeId: string, month: Month, additionalSpent: Cents) => {
    const history = histories.get(envelopeId) ?? [];
    const result = checkSpend(
      envelopeAsOf(history, month),
      additionalSpent,
      laterReserve(history, month),
    );
    if (result.shortfall === 0) return;
    const later = laterShorts(history, month, additionalSpent);
    const ownShort = Math.max(0, -result.remainingAfter - result.fromSaved);
    const laterGives = laterMonthsGive(later, ownShort, result.stillShort);
    shortfalls.push({ ...result, envelopeId, month, later, laterGives });
  };

  for (const tx of pending) {
    const month = monthOf(tx.date);
    for (const line of tx.allocations) {
      if (line.amount < 0) check(line.envelopeId, month, -line.amount);
    }
    const payment = payments.get(tx.accountId);
    if (payment && tx.isTransfer && tx.amount > 0) check(payment, month, tx.amount);
  }
  return shortfalls;
}

/**
 * What changing or deleting transactions would leave short by taking back
 * money they gave an envelope (decided in v0.72.0): a refund deleted,
 * lowered, redated, moved to another envelope or marked Income, or a card
 * purchase that no longer fills its card's payment envelope. `after` is the
 * budget with the change (and any covers) made, `ids` the transactions that
 * change. An envelope is short only by what it ends up further below $0.00
 * than in `before`: its Remaining that month, or its Saved in a later one.
 * New spending is transactionShortfalls' part.
 */
export function takenBackShortfalls(
  before: BudgetData,
  after: BudgetData,
  ids: ReadonlySet<string>,
): TransactionShortfall[] {
  const net = (data: BudgetData) => {
    const totals = new Map<string, { envelopeId: string; month: Month; amount: Cents }>();
    for (const tx of data.transactions) {
      if (!ids.has(tx.id)) continue;
      for (const { envelopeId, month, amount } of transactionEffects(data, tx)) {
        if (envelopeId === null) continue;
        const key = `${envelopeId}|${month}`;
        const sum = (totals.get(key)?.amount ?? 0) + amount;
        totals.set(key, { envelopeId, month, amount: sum });
      }
    }
    return totals;
  };
  const kept = net(after);
  const oldHistories = envelopeHistories(before);
  const newHistories = envelopeHistories(after);
  const shortfalls: TransactionShortfall[] = [];
  for (const [key, { envelopeId, month, amount }] of net(before)) {
    if (amount <= 0 || (kept.get(key)?.amount ?? 0) >= amount) continue;
    const oldRows = oldHistories.get(envelopeId) ?? [];
    const newRows = newHistories.get(envelopeId) ?? [];
    const further = (now: Cents, was: Cents) => Math.max(0, Math.max(0, -now) - Math.max(0, -was));
    const row = envelopeAsOf(newRows, month);
    const ownShort = further(row.remaining, envelopeAsOf(oldRows, month).remaining);
    const later = shortMonths(
      newRows
        .filter((r) => r.month > month)
        .map((r) => ({ row: r, short: further(r.saved, envelopeAsOf(oldRows, r.month).saved) })),
    );
    const worst = later.reduce<LaterShort | null>(
      (most, l) => (l.short > (most?.short ?? 0) ? l : most),
      null,
    );
    const laterShort = worst?.short ?? 0;
    const fromSaved = Math.min(ownShort, Math.max(0, row.saved));
    const stillShort = Math.max(ownShort - fromSaved, laterShort);
    if (fromSaved + stillShort === 0) continue;
    shortfalls.push({
      envelopeId,
      month,
      remainingAfter: row.remaining,
      shortfall: fromSaved + stillShort,
      fromSaved,
      stillShort,
      heldBy: laterShort > ownShort - fromSaved ? worst!.month : null,
      later,
      laterGives: laterMonthsGive(later, ownShort - fromSaved, stillShort),
    });
  }
  return shortfalls;
}

/** The budget with `month`'s Expected income set (null clears it), for showing a save at once. */
export function withExpectedIncome(
  data: BudgetData,
  month: Month,
  amount: Cents | null,
): BudgetData {
  const others = data.monthPlans.filter((p) => p.month !== month);
  return {
    ...data,
    monthPlans: amount === null ? others : [...others, { month, expectedIncome: amount }],
  };
}

/** A change to one envelope's stored month, such as a cover makes. */
export interface EnvelopeMonthChange {
  envelopeId: string;
  month: Month;
  assigned?: Cents;
  released?: Cents;
}

/**
 * The budget as it would be after saving pending transactions (replacing
 * any with the same id), deleting those in `removed` and changing envelope months. Used to plan covers
 * before anything is saved; the real save then makes the same changes.
 */
export function budgetWith(
  data: BudgetData,
  pending: readonly PendingTransaction[],
  changes: readonly EnvelopeMonthChange[] = [],
  removed: readonly string[] = [],
): BudgetData {
  const ids = new Set([...pending.map((p) => p.id), ...removed]);
  const added: Transaction[] = pending.map((p, index) => ({
    id: p.id ?? `pending-${index}`,
    accountId: p.accountId,
    date: p.date,
    amount: p.amount,
    payee: "",
    memo: "",
    isTransfer: p.isTransfer,
    isIncome: p.isIncome,
    onCardDebt: p.onCardDebt ?? false,
    transferId: p.isTransfer ? "pending" : null,
    voided: false,
    allocations: [...p.allocations],
    importKey: null,
    reconciled: false,
    tagIds: [],
  }));
  return {
    ...data,
    transactions: [...data.transactions.filter((tx) => !ids.has(tx.id)), ...added],
    // Records for the same envelope and month add up (see ledgerFor).
    envelopeMonths: [
      ...data.envelopeMonths,
      ...changes.map((c) => ({
        envelopeId: c.envelopeId,
        month: c.month,
        assigned: c.assigned ?? 0,
        released: c.released ?? 0,
        planned: 0,
      })),
    ],
  };
}

/**
 * The budget as it will be once one envelope-month change is saved: Assigned
 * moved by `assigned` and/or Planned set to `planned`. Lets the Budget page
 * show an edit straight away, before the store confirms it.
 */
export function withEnvelopeMonth(
  data: BudgetData,
  envelopeId: string,
  month: Month,
  change: { assigned?: Cents; planned?: Cents },
): BudgetData {
  let found = false;
  const envelopeMonths = data.envelopeMonths.map((r) => {
    if (found || r.envelopeId !== envelopeId || r.month !== month) return r;
    found = true;
    return {
      ...r,
      assigned: r.assigned + (change.assigned ?? 0),
      planned: change.planned ?? r.planned,
    };
  });
  if (!found) {
    envelopeMonths.push({
      envelopeId,
      month,
      assigned: change.assigned ?? 0,
      released: 0,
      planned: change.planned ?? 0,
    });
  }
  return { ...data, envelopeMonths };
}

/** A transaction as a batch change leaves it: changed, or null when deleted. */
export interface BatchChange {
  before: Transaction;
  after: Transaction | null;
}

/**
 * What a batch change would leave short (decided in v0.54.0): an envelope
 * (`envelopeId`) or Available to Assign (`envelopeId` null), from `month`
 * on, by `short` more than it already was. `transactionIds` are the
 * changed transactions that take money from it in that month or earlier:
 * unticking them is what fixes it.
 */
export interface BatchShortfall {
  envelopeId: string | null;
  month: Month;
  short: Cents;
  transactionIds: string[];
}

/** Money one transaction puts into each envelope (null: Available to Assign) per month. */
function transactionEffects(
  data: BudgetData,
  tx: Transaction | null,
): { envelopeId: string | null; month: Month; amount: Cents }[] {
  if (!tx || tx.voided) return [];
  const account = data.accounts.find((a) => a.id === tx.accountId);
  if (!account?.onBudget) return [];
  const month = monthOf(tx.date);
  const payment = cardPaymentEnvelopes(data).get(tx.accountId);
  const effects: { envelopeId: string | null; month: Month; amount: Cents }[] = tx.allocations.map(
    (a) => ({ envelopeId: a.envelopeId, month, amount: a.amount }),
  );
  const settled = tx.isTransfer || (tx.amount < 0 && tx.allocations.length > 0);
  if (payment && settled) effects.push({ envelopeId: payment, month, amount: -tx.amount });
  if (tx.isIncome && !payment) effects.push({ envelopeId: null, month, amount: tx.amount });
  return effects;
}

/** How far an envelope month is below $0.00: Remaining, and Saved after a later release. */
const shortOf = (row: EnvelopeMonth) => Math.max(0, -row.remaining) + Math.max(0, -row.saved);

/**
 * The budget after a batch of deletes, moves or new dates (no cover asked:
 * a batch never prompts), and what it would leave short that was not
 * already: each envelope's first month whose Remaining or Saved would be
 * further below $0.00, and the first month that would be further Over
 * Assigned. Empty when the batch is safe to save.
 */
export function batchShortfalls(
  data: BudgetData,
  changes: readonly BatchChange[],
): BatchShortfall[] {
  const replaced = new Map(changes.map((c) => [c.before.id, c.after]));
  const after: BudgetData = {
    ...data,
    transactions: data.transactions.flatMap((tx) => {
      if (!replaced.has(tx.id)) return [tx];
      const next = replaced.get(tx.id);
      return next ? [next] : [];
    }),
  };
  // How each change moves money, per envelope and month (negative = takes).
  const diffs = changes.map((c) => {
    const diff = new Map<string, Cents>();
    const add = (e: { envelopeId: string | null; month: Month; amount: Cents }, sign: number) => {
      const key = `${e.envelopeId ?? ""}|${e.month}`;
      diff.set(key, (diff.get(key) ?? 0) + sign * e.amount);
    };
    transactionEffects(after, c.after).forEach((e) => add(e, 1));
    transactionEffects(data, c.before).forEach((e) => add(e, -1));
    return { id: c.before.id, diff };
  });
  const takers = (envelopeId: string | null, month: Month) =>
    diffs
      .filter(({ diff }) =>
        [...diff].some(([key, amount]) => {
          const [e, m] = key.split("|") as [string, Month];
          return e === (envelopeId ?? "") && m <= month && amount < 0;
        }),
      )
      .map(({ id }) => id);

  const shortfalls: BatchShortfall[] = [];
  const beforeHistories = envelopeHistories(data);
  for (const [envelopeId, history] of envelopeHistories(after)) {
    const old = beforeHistories.get(envelopeId) ?? [];
    for (const row of history) {
      const short = shortOf(row) - shortOf(envelopeAsOf(old, row.month));
      if (short > 0) {
        shortfalls.push({
          envelopeId,
          month: row.month,
          short,
          transactionIds: takers(envelopeId, row.month),
        });
        break;
      }
    }
  }

  const months = changes.flatMap((c) =>
    [c.before, c.after ?? c.before].map((t) => monthOf(t.date)),
  );
  if (months.length > 0) {
    const first = months.reduce((a, b) => (a < b ? a : b));
    const last = lastMonthWithData(data, lastMonthWithData(after, first));
    for (let m = first; m <= last; m = addMonths(m, 1)) {
      const short =
        overAssigned(availableToAssignFor(after, m)) - overAssigned(availableToAssignFor(data, m));
      if (short > 0) {
        shortfalls.push({ envelopeId: null, month: m, short, transactionIds: takers(null, m) });
        break;
      }
    }
  }
  return shortfalls;
}

/**
 * Envelopes that can give something in `month` without going negative, for
 * covering another envelope (a part each, since v0.78.0). Never a card's
 * payment envelope (v0.68.3): its money is set aside to pay the card, so
 * taking it would only leave more card debt.
 */
export function coverSources(view: BudgetMonthView, excludeId: string): EnvelopeRow[] {
  return view.groups
    .flatMap((g) => g.envelopes)
    .filter((e) => e.id !== excludeId && !e.card && givable(e) > 0);
}

/**
 * How an envelope stands against its goal (display only, like Planned: it
 * changes no other number), as of today.
 *
 * A goal by a date counts the envelope's money this month (Saved +
 * Remaining):
 *
 * - "met": the money reaches the goal amount (whatever the date). Never for
 *   one that repeats, which does not end.
 * - "past": the goal date is before today and the goal is not met.
 * - "open": still time. The pace is worked out a month at a time (v0.68.4):
 *   this month's share is what was still to go when the month began
 *   (goal − Saved carried in) spread over the months left, this month
 *   included, rounded up to the cent. It stays put while the month goes on,
 *   so assigning it does not shrink it. What the envelope has gained this
 *   month (assigned and moved in, refunds, less spending) counts toward the
 *   share; `thisMonth.left` is what is still to assign for it. `perMonth` is
 *   what each later month needs once this month's share is in, so assigning
 *   more than the share lowers it and less leaves it as it was. Only
 *   monthly amounts: no pace a week or a day (decided in v0.68.4).
 *
 * The goals that come back (v0.75.0) are always "open", and only Assigned
 * counts toward their share, so paying the bill or buying the groceries
 * never makes them ask for the same money twice in a month:
 *
 *   By a date, repeating: share as above, toward the first date in this
 *                         month or later (`due`)
 *   Set aside monthly:    left = amount − Assigned
 *   Refill monthly:       left = amount − (Saved carried in + Assigned)
 */
export interface GoalProgress {
  status: "open" | "met" | "past";
  goal: Cents;
  /** The date worked toward; null for a monthly goal. */
  due: IsoDate | null;
  /**
   * What counts towards the goal (never below 0): the envelope's money for a
   * goal by a date, this month's Assigned for Set aside, and for Refill what
   * was carried in and Assigned. A monthly goal's never falls by spending.
   */
  have: Cents;
  /** The part of `have` that was left over when the month began (Refill; 0 for the others). */
  carried: Cents;
  /**
   * What is still to reach: goal − have, never below 0. In the month a
   * repeating goal is due, what is still to assign, as the bill may be paid.
   */
  left: Cents;
  /** have ÷ goal, from 0 to 1. */
  fraction: number;
  /** Days from today to the goal date, not counting today (0 on the date itself or after it). */
  days: number;
  /** The same time as whole calendar months and the days after them. */
  timeLeft: { months: number; days: number };
  /** Months to assign in: this month through the goal's month. */
  months: number;
  /** This month's part of the pace (all 0 unless "open"). */
  thisMonth: {
    month: Month;
    /** This month's share, fixed when the month began. */
    share: Cents;
    /** What came in this month toward it (never below 0). */
    done: Cents;
    /** What is still to assign this month, never below 0. */
    left: Cents;
  };
  /** What to assign each month after this one; 0 in the goal's month and for a monthly goal. */
  perMonth: Cents;
}

const dayNumber = (date: IsoDate) => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d) / 86_400_000;
};

const monthNumber = (month: Month) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return y * 12 + m;
};

/** Whole calendar months from `from` to `to` (a later date), then the days after them. */
function monthsAndDays(from: IsoDate, to: IsoDate): { months: number; days: number } {
  const [fy, fm, fd] = from.split("-").map(Number) as [number, number, number];
  const [ty, tm, td] = to.split("-").map(Number) as [number, number, number];
  let months = ty * 12 + tm - (fy * 12 + fm);
  if (td < fd) months -= 1;
  if (months <= 0) return { months: 0, days: Math.max(0, dayNumber(to) - dayNumber(from)) };
  // The same day `months` months on, on the month's last day when it is shorter.
  const index = fy * 12 + (fm - 1) + months;
  const year = Math.floor(index / 12);
  const mon = index % 12;
  const lastDay = new Date(Date.UTC(year, mon + 1, 0)).getUTCDate();
  const anchor = Date.UTC(year, mon, Math.min(fd, lastDay)) / 86_400_000;
  return { months, days: dayNumber(to) - anchor };
}

/**
 * `now` is the envelope this month (today's month, whatever month the page
 * shows): Saved carried in, Assigned, and its money now.
 */
export function goalProgress(
  goal: GoalDetails,
  now: Pick<EnvelopeMonth, "savedAtStart" | "assigned" | "envelopeMoney">,
  today: IsoDate,
): GoalProgress {
  assertCents(goal.amount, "goal");
  assertCents(now.envelopeMoney, "envelope money");
  assertCents(now.savedAtStart, "saved at start");
  assertCents(now.assigned, "assigned");
  const month = monthOf(today);
  const put = now.savedAtStart + now.assigned;
  const have = Math.max(
    0,
    goal.kind === "by_date" ? now.envelopeMoney : goal.kind === "refill" ? put : now.assigned,
  );
  const left = Math.max(0, goal.amount - have);
  const base: GoalProgress = {
    status: "open",
    goal: goal.amount,
    due: null,
    have,
    carried: goal.kind === "refill" ? Math.max(0, have - Math.max(0, now.assigned)) : 0,
    left,
    fraction: goal.amount > 0 ? Math.min(1, have / goal.amount) : 1,
    days: 0,
    timeLeft: { months: 0, days: 0 },
    months: 0,
    thisMonth: { month, share: 0, done: 0, left: 0 },
    perMonth: 0,
  };
  const atStart = Math.max(0, goal.amount - Math.max(0, now.savedAtStart));
  const assigned = Math.max(0, now.assigned);
  if (goal.kind !== "by_date") {
    const share = goal.kind === "refill" ? atStart : goal.amount;
    return { ...base, thisMonth: { month, share, done: assigned, left } };
  }

  const due = goalDateFor(goal, month);
  const repeats = goal.repeatMonths !== null;
  if (!repeats && left === 0) return { ...base, due, status: "met" };
  if (!repeats && due < today) return { ...base, due, status: "past" };
  const months = monthNumber(monthOf(due)) - monthNumber(month) + 1;
  const share = Math.ceil(atStart / months);
  const gained = repeats ? now.assigned : now.envelopeMoney - now.savedAtStart;
  const missing = repeats ? Math.max(0, goal.amount - put) : left;
  const thisLeft = Math.min(missing, Math.max(0, share - gained));
  return {
    ...base,
    due,
    left: repeats && months === 1 ? thisLeft : left,
    days: Math.max(0, dayNumber(due) - dayNumber(today)),
    timeLeft: monthsAndDays(today, due),
    months,
    thisMonth: { month, share, done: Math.max(0, gained), left: thisLeft },
    perMonth: months > 1 ? Math.ceil(Math.max(0, left - thisLeft) / (months - 1)) : 0,
  };
}

/**
 * What each envelope's active goal still asks to assign in today's month,
 * by envelope; those with nothing left are not in it. The Budget page's
 * "Goal: $X left to assign" line (v0.75.0), display only.
 */
export function goalsLeftToAssign(data: BudgetData, today: IsoDate): Map<string, Cents> {
  const { histories } = ledgerFor(data);
  const left = new Map<string, Cents>();
  for (const goal of data.goals) {
    if (goal.archivedAt !== null) continue;
    const now = envelopeAsOf(histories.get(goal.envelopeId) ?? [], monthOf(today));
    const amount = goalProgress(goal, now, today).thisMonth.left;
    if (amount > 0) left.set(goal.envelopeId, amount);
  }
  return left;
}

/** What an envelope spent in a month (or on average), and how much of it Saved paid. */
export interface PlanningSpent {
  /** Spent as the Budget page shows it: refunds taken off, never below $0.00. */
  spent: Cents;
  /**
   * The part paid with money released from Saved: the smaller of Spent and
   * Released. None in a month that moved more into Saved than it released.
   */
  fromSaved: Cents;
}

/** An envelope's goal, seen from a month being planned. */
export interface PlanningGoal {
  goal: GoalDetails;
  /** The date the planned month works toward; null for a monthly goal. */
  due: IsoDate | null;
  /** The envelope's money already reaches it. Never for a goal that comes back: it does not end. */
  reached: boolean;
  /**
   * What to plan that month: for a goal by a date, the same amount each
   * month through it; 0 when nothing more is needed.
   */
  perMonth: Cents;
}

/** What is shown beside each envelope while a month is planned (display only). */
export interface PlanningFigures {
  /** The month before the planned one, or today's when that has not begun; `soFar` while it goes on. */
  last: { month: Month; soFar: boolean };
  /** The finished months the averages cover (see finishedMonthsBefore). */
  averageMonths: Month[];
  /** By envelope; card payment envelopes are left out, as they have no Planned. */
  envelopes: Map<
    string,
    { last: PlanningSpent; average: PlanningSpent | null; goal: PlanningGoal | null }
  >;
}

function planningSpent(state: EnvelopeMonth): PlanningSpent {
  return {
    spent: state.outflow,
    fromSaved: Math.max(0, Math.min(state.outflow, state.released)),
  };
}

/**
 * What a goal needs from the month being planned (v0.74.0):
 *
 *   (goal − money expected when the month begins) ÷ months through the goal's,
 *   both included, rounded up to the cent.
 *
 * Expected money is what the envelope holds, plus, for every month before
 * the planned one that is not over, what is Planned but not Assigned yet
 * (or money planned for December would be asked for again in January). In
 * today's month it is the Saved carried in, so this is the same share the
 * envelope sheet shows (`thisMonth.share` in goalProgress). Null for a goal
 * dated before the month, or already past.
 *
 * Goals that come back (v0.75.0), never null: one that repeats works toward
 * its first date in the planned month or later, and a bill due before then
 * counts as paid. Set aside needs its amount. Refill needs its amount less
 * the Saved carried in; planned ahead, less only what is in Saved now, since
 * what Remains may still be spent.
 */
function planningGoal(
  goal: GoalDetails,
  history: readonly EnvelopeMonth[],
  planned: ReadonlyMap<Month, Cents>,
  month: Month,
  today: IsoDate,
): PlanningGoal | null {
  const now = monthOf(today);
  const details = { goal, due: null, reached: false };
  if (goal.kind === "set_aside") return { ...details, perMonth: goal.amount };
  if (goal.kind === "refill") {
    const held =
      month > now ? envelopeAsOf(history, now).saved : envelopeAsOf(history, month).savedAtStart;
    return { ...details, perMonth: Math.max(0, goal.amount - Math.max(0, held)) };
  }

  const repeats = goal.repeatMonths !== null;
  const due = goalDateFor(goal, month);
  if (!repeats && (monthOf(due) < month || due < today)) return null;
  const startOf = (m: Month) => envelopeAsOf(history, m).savedAtStart;
  let expected = startOf(month < now ? month : now);
  for (let m = now; m < month; m = addMonths(m, 1)) {
    const extra = Math.max(0, (planned.get(m) ?? 0) - envelopeAsOf(history, m).assigned);
    expected += startOf(addMonths(m, 1)) - startOf(m) + extra;
    if (repeats && monthOf(goalDateFor(goal, m)) === m) {
      expected = Math.max(0, expected - goal.amount);
    }
  }
  const months = monthNumber(monthOf(due)) - monthNumber(month) + 1;
  const need = Math.max(0, goal.amount - Math.max(0, expected));
  return {
    goal,
    due,
    reached: !repeats && envelopeAsOf(history, now).envelopeMoney >= goal.amount,
    perMonth: Math.ceil(need / months),
  };
}

/**
 * The figures beside each envelope while `month` is planned: what it spent
 * last month, its average, and what its goal needs. Display only: they
 * change no other number.
 */
export function planningFigures(data: BudgetData, month: Month, today: IsoDate): PlanningFigures {
  const { histories } = ledgerFor(data);
  const now = monthOf(today);
  const before = addMonths(month, -1);
  const last = before > now ? now : before;
  const averageMonths = finishedMonthsBefore(data, month, now);
  const envelopes: PlanningFigures["envelopes"] = new Map();
  for (const envelope of data.envelopes) {
    if (envelope.cardAccountId !== null) continue;
    const history = histories.get(envelope.id) ?? [];
    const spentIn = (m: Month) => planningSpent(envelopeAsOf(history, m));
    const past = averageMonths.map(spentIn);
    const mean = (key: keyof PlanningSpent) =>
      Math.round(past.reduce((sum, p) => sum + p[key], 0) / past.length);
    const goal = data.goals.find((g) => g.envelopeId === envelope.id && g.archivedAt === null);
    const planned = new Map(
      data.envelopeMonths
        .filter((r) => r.envelopeId === envelope.id)
        .map((r) => [r.month, r.planned]),
    );
    envelopes.set(envelope.id, {
      last: spentIn(last),
      average: past.length > 0 ? { spent: mean("spent"), fromSaved: mean("fromSaved") } : null,
      goal: goal ? planningGoal(goal, history, planned, month, today) : null,
    });
  }
  return { last: { month: last, soFar: last === now }, averageMonths, envelopes };
}
