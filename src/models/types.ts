/**
 * The app's own shapes for budget data. They mirror the database tables but
 * use camelCase and leave out columns the app does not need. The data stores
 * (supabaseStore.ts, memoryStore.ts) convert to and from these.
 */
import type { DueRule } from "./dueDates";
import type { Cents } from "./money";
import type { IncomeRule } from "./incomeRules";
import type { Payee } from "./payees";
import type { Tag } from "./tags";
import type { ImportFormat } from "./transactionImport";

/** "YYYY-MM-DD" in the household's local calendar. */
export type IsoDate = string;

/**
 * Where a budget is in its one-time setup (v0.70.0, see setup.ts): "setup"
 * while the setup overlay shows (a new budget), "assign" while the Budget
 * page's assign notice shows, "done" after (and for every older budget).
 */
export type SetupStep = "setup" | "assign" | "done";

export interface Household {
  id: string;
  name: string;
  setupStep: SetupStep;
}

/** Checking holds money; a credit card's balance is normally negative (money owed). */
export type AccountType = "checking" | "credit_card";

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  /** Signed like every amount: a card that owes $50 opens at -5000. */
  openingBalance: Cents;
  openingDate: IsoDate;
  onBudget: boolean;
  /** Set when the account is closed; accounts are never deleted. */
  closedAt: string | null;
  /** Column mapping from this account's last CSV import. */
  importFormat: ImportFormat | null;
}

export interface EnvelopeGroup {
  id: string;
  name: string;
  position: number;
}

export interface Envelope {
  id: string;
  groupId: string;
  name: string;
  position: number;
  /**
   * Set on a credit card's payment envelope: the card it pays. Card activity
   * fills and empties it; transactions are never categorized to it.
   */
  cardAccountId: string | null;
  /**
   * When its bill is due and how that repeats (a day every month, every few
   * months, weekly…); null for none. Display only, like Planned (see dueDates.ts).
   */
  due: DueRule | null;
}

/** What was stored for one envelope in one month. */
export interface EnvelopeMonthRecord {
  envelopeId: string;
  month: string;
  assigned: Cents;
  /** From Saved into Remaining; negative when more went into Saved (v0.73.0). */
  released: Cents;
  planned: Cents;
}

/**
 * The income the household expects in one month, set on the Budget page.
 * The month's Planned amounts may add up to no more than it.
 * Display only, like Planned: it changes no other number. A month with no
 * record has no Expected income, and so no limit.
 */
export interface MonthPlan {
  month: string;
  expectedIncome: Cents;
}

/**
 * What an envelope's goal asks for. A union told apart by `kind`, so only a
 * goal by a date carries one.
 */
export type GoalDetails =
  /**
   * An amount to have in the envelope (Saved + Remaining) by a date. With
   * `repeatMonths` (v0.75.0) it starts again for the next date, that many
   * months later; `date` is then the first one.
   */
  | { kind: "by_date"; amount: Cents; date: IsoDate; repeatMonths: GoalRepeat | null }
  /** The same amount assigned every month (v0.75.0). */
  | { kind: "set_aside"; amount: Cents }
  /** Up to this amount every month, what was left over counted (v0.75.0). */
  | { kind: "refill"; amount: Cents };

/** How many months apart a repeating goal's dates are; 12 is every year. */
export type GoalRepeat = 2 | 3 | 4 | 6 | 12;

/**
 * An envelope's goal. Display only, like Planned: it changes no other
 * number. An envelope has at most one active goal; an archived one is kept
 * but no longer shown. A card's payment envelope never has one.
 */
export type EnvelopeGoal = GoalDetails & {
  id: string;
  envelopeId: string;
  /** Set when the goal was archived (after it was met). */
  archivedAt: string | null;
};

/** The part of a transaction given to one envelope. */
export interface Allocation {
  envelopeId: string;
  amount: Cents;
}

export interface Transaction {
  id: string;
  accountId: string;
  date: IsoDate;
  /** Signed: inflow positive, outflow negative. */
  amount: Cents;
  payee: string;
  memo: string;
  /** Both sides of a transfer are marked; neither is spending or income. */
  isTransfer: boolean;
  /**
   * Marked Income: an inflow that goes to Available to Assign. An inflow
   * that is neither Income, in an envelope nor a transfer is "to review" and
   * does not count yet.
   */
  isIncome: boolean;
  /**
   * Put on card debt: a card purchase in no envelope that the household
   * decided to carry as card debt, so it is not "to review". Only a mark:
   * like any card purchase in no envelope it raises what the card owes and
   * nothing else. What it was for is kept with a tag and the memo.
   */
  onCardDebt: boolean;
  /** Shared by the two sides of a transfer (see transfers.ts); null otherwise. */
  transferId: string | null;
  voided: boolean;
  /** Empty = Uncategorized. */
  allocations: Allocation[];
  /** Set on imported transactions, to recognise the same bank row again. */
  importKey: string | null;
  /**
   * Ticked off against the bank (the colored bank icon on Accounts). Only a mark:
   * it changes no budget math and does not lock the transaction.
   */
  reconciled: boolean;
  /** The household tags it carries (see tags.ts); only labels, no budget math. */
  tagIds: string[];
}

/**
 * A bank statement an account was matched to (see statements.ts): its end
 * date and ending balance, signed like every balance (a card's is negative
 * when it owes). Only a record: no budget math.
 */
export interface AccountStatement {
  id: string;
  accountId: string;
  endDate: IsoDate;
  balance: Cents;
}

/** Everything one household's budget needs, loaded at once. */
export interface BudgetData {
  household: Household;
  accounts: Account[];
  groups: EnvelopeGroup[];
  envelopes: Envelope[];
  envelopeMonths: EnvelopeMonthRecord[];
  /** Expected income, one per month that has it (see MonthPlan). */
  monthPlans: MonthPlan[];
  transactions: Transaction[];
  /** Rules that mark matching inflows as Income (see incomeRules.ts). */
  incomeRules: IncomeRule[];
  /** The household's transaction tags (see tags.ts). */
  tags: Tag[];
  /** Envelope goals, archived ones included (see goals.ts). */
  goals: EnvelopeGoal[];
  /** The household's saved payees, suggested in the transaction form (see payees.ts). */
  payees: Payee[];
  /** Finished bank statements, every account's (see statements.ts). */
  statements: AccountStatement[];
}
