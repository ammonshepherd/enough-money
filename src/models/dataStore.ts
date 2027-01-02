/**
 * The contract between controllers and wherever data lives. Controllers only
 * use this interface, so the real Supabase store and the in-memory store used
 * by UI tests are interchangeable ("dependency injection").
 */
import type { Backup } from "./backup";
import type { BudgetChoice } from "./deleteAccount";
import type { DueRule } from "./dueDates";
import type { EmailLink } from "./emailLink";
import type { EnvelopePlanRow, PlannedAmount } from "./envelopePlan";
import type {
  BudgetSummary,
  HouseholdPeople,
  IncomingInvite,
  InviteOutcome,
  NewBudget,
} from "./household";
import type { Cents } from "./money";
import type { Month } from "./month";
import type { ImportedTransaction, ImportFormat } from "./transactionImport";
import type { NewIncomeRule } from "./incomeRules";
import type { TagDetails } from "./tags";
import type { TransferInput } from "./transfers";
import type { AccountType, Allocation, BudgetData, GoalDetails, IsoDate, SetupStep } from "./types";

export interface UserSession {
  userId: string;
  email: string;
  /** The name the user chose (Manage → Account Info), "" when none. */
  displayName: string;
}

/** The account details that can be edited after it is added. */
export interface AccountDetails {
  name: string;
  openingBalance: Cents;
  openingDate: IsoDate;
}

/** The type (and whether it is a tracking account) is chosen once, when the account is added. */
export interface NewAccount extends AccountDetails {
  type: AccountType;
  /**
   * False for a tracking account: off budget and standalone (no envelopes,
   * Income or transfers). Only a checking-type account can be off budget.
   * Defaults to true.
   */
  onBudget?: boolean;
}

export interface TransactionInput {
  /** Omit to create; set to update. */
  id?: string;
  accountId: string;
  date: IsoDate;
  amount: Cents;
  payee: string;
  memo: string;
  /** An inflow to Available to Assign (needs no allocations and a positive amount). */
  isIncome: boolean;
  /**
   * Put on card debt (see Transaction.onCardDebt): only a card purchase
   * with no allocations. Omit for false.
   */
  onCardDebt?: boolean;
  /**
   * One line per envelope, each with the transaction's sign, summing to the
   * amount (several = a split; see splits.ts). Empty = Uncategorized.
   * Transfers are saved with saveTransfer.
   */
  allocations: Allocation[];
  /** Its tags, replacing those it had. Omit to keep them (none for a new one). */
  tagIds?: string[];
  /**
   * Whether it is marked reconciled with the bank (only a mark: no budget
   * math). Omit to keep the mark (not reconciled for a new one).
   */
  reconciled?: boolean;
}

export interface DataStore {
  getSession(): Promise<UserSession | null>;
  /**
   * Calls back on sign-in and sign-out; returns an unsubscribe function.
   * `signedOut` is true when a session just ended, here or because Supabase
   * no longer accepts it (not when there was none to begin with).
   */
  onSessionChange(callback: (session: UserSession | null, signedOut: boolean) => void): () => void;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  /**
   * Signs in with the token from an Invite user, Reset password or Change
   * email address email (see emailLink.ts) and returns who it signed in.
   * Null only for the first of a Change email address email's two links,
   * which changes nothing yet.
   */
  verifyEmailLink(link: EmailLink): Promise<UserSession | null>;
  /** Sets the signed-in user's password (at least MIN_PASSWORD_LENGTH characters). */
  setPassword(password: string): Promise<void>;
  /**
   * Manage → Account Info → Change password: checks the current password (WRONG_PASSWORD
   * in signInDetails.ts), then sets the new one.
   */
  changePassword(currentPassword: string, newPassword: string): Promise<void>;
  /**
   * Manage → Account Info → Change email: checks the current password, then asks Supabase
   * Auth to email a confirmation link to the old and the new address. The
   * email changes once both are opened. EMAIL_TAKEN when another account
   * already uses it.
   */
  changeEmail(currentPassword: string, newEmail: string): Promise<void>;
  /**
   * Manage → Account Info: sets the signed-in user's display name (kept with
   * their sign-in, not the household; "" removes it). Session listeners hear
   * the change. The name is checked by cleanDisplayName.
   */
  setDisplayName(name: string): Promise<void>;
  /**
   * Manage → Account Info → Delete account (v0.79.0): checks the password, then deletes
   * the signed-in person, all or nothing, and signs them out. `choices` says
   * what happens to each budget they own (budgetChoices in deleteAccount.ts);
   * refused when it no longer fits those budgets.
   */
  deleteAccount(password: string, choices: BudgetChoice[]): Promise<void>;
  /**
   * Whether the signed-in account was deleted, on another device: its
   * sign-in here keeps working for up to an hour, but reaches nothing.
   */
  accountGone(): Promise<boolean>;
  /** Emails a Reset password link. Says nothing about whether the account exists. */
  sendPasswordReset(email: string): Promise<void>;

  /** The signed-in user's budgets, newest first (v0.77.0); none before they have one. */
  listBudgets(): Promise<BudgetSummary[]>;
  /**
   * One whole budget, and nothing of any other: null when the user isn't in
   * it (deleted, or they were removed). Without an id, their newest budget,
   * or null when they have none.
   */
  load(householdId?: string): Promise<BudgetData | null>;
  /**
   * Makes a budget the user owns, all or nothing, and resolves to its id.
   * Every row from a backup gets a fresh id. Rejects a file that breaks any
   * database rule.
   */
  createBudget(budget: NewBudget): Promise<string>;
  /** The owner deletes a budget with everything in it, for everyone. */
  deleteBudget(householdId: string): Promise<void>;
  /** Renames the budget (1–100 characters once trimmed; Manage → Budgets). */
  renameHousehold(householdId: string, name: string): Promise<void>;
  /** Moves the budget's one-time setup on (v0.70.0, see setup.ts). */
  setSetupStep(householdId: string, step: SetupStep): Promise<void>;

  /** The household's members (with their emails) and the emails invited to join. */
  loadPeople(householdId: string): Promise<HouseholdPeople>;
  /**
   * The owner invites an email (checkInvite's rules; at most
   * MAX_HOUSEHOLD_PEOPLE counting invites), through the
   * invite-household-member Edge Function, which also sends Supabase's
   * Invite user email unless the email already has an account.
   */
  inviteMember(householdId: string, email: string): Promise<InviteOutcome>;
  /** The owner takes an invite back. */
  cancelInvite(inviteId: string): Promise<void>;
  /** The owner takes a member (never the owner) out of the household. */
  removeMember(householdId: string, userId: string): Promise<void>;
  /** A member (not the owner) leaves. */
  leaveHousehold(householdId: string): Promise<void>;
  /** Invites to the signed-in user's email, oldest first. */
  incomingInvites(): Promise<IncomingInvite[]>;
  /** Joins the invite's budget as a member, next to the user's own; resolves to its id. */
  acceptInvite(inviteId: string): Promise<string>;
  /** Says no to an invite (it is deleted). */
  declineInvite(inviteId: string): Promise<void>;

  addAccount(householdId: string, account: NewAccount): Promise<void>;
  /** Changes an account's name, opening balance and opening date. */
  updateAccount(accountId: string, account: AccountDetails): Promise<void>;
  closeAccount(accountId: string): Promise<void>;
  /**
   * Takes back an account added by mistake during setup (v0.70.0): only
   * while the budget's setup is to do and nothing uses it; a card's payment
   * envelope goes with it. Accounts are otherwise closed, never deleted.
   */
  removeSetupAccount(accountId: string): Promise<void>;

  addGroup(householdId: string, name: string, position: number): Promise<void>;
  addEnvelope(householdId: string, groupId: string, name: string, position: number): Promise<void>;
  deleteEnvelope(envelopeId: string): Promise<void>;
  deleteGroup(groupId: string): Promise<void>;
  renameGroup(groupId: string, name: string): Promise<void>;
  /** A card's payment envelope cannot be renamed: it is named after its card. */
  renameEnvelope(envelopeId: string, name: string): Promise<void>;
  /** Sets when the envelope is due and how that repeats, or null for none. Card payment envelopes too. */
  setDue(envelopeId: string, due: DueRule | null): Promise<void>;
  /**
   * Moves an envelope to another group, at `position` there. A card's payment
   * envelope stays in its group.
   */
  moveEnvelope(envelopeId: string, groupId: string, position: number): Promise<void>;
  /** Saves a new order. The list names every group of the household once, top first. */
  reorderGroups(householdId: string, groupIds: string[]): Promise<void>;
  /** Saves a new order. The list names every envelope of the group once, top first. */
  reorderEnvelopes(groupId: string, envelopeIds: string[]): Promise<void>;

  /**
   * Adds to (not replaces) an envelope's Assigned and Released for a month.
   * Either may end up negative: Released does when money is moved into Saved.
   */
  adjustEnvelopeMonth(
    envelopeId: string,
    month: Month,
    change: { assigned?: Cents; released?: Cents },
  ): Promise<void>;
  moveBetweenEnvelopes(fromId: string, toId: string, month: Month, amount: Cents): Promise<void>;
  setPlanned(householdId: string, envelopeId: string, month: Month, planned: Cents): Promise<void>;
  /** All or nothing: sets Planned for several envelopes in one month. */
  setPlannedAmounts(householdId: string, month: Month, rows: PlannedAmount[]): Promise<void>;
  /**
   * All or nothing: creates the groups and envelopes a plan names that do not
   * exist yet (matching names ignoring case) and sets each one's Planned for
   * the month.
   */
  importEnvelopePlan(
    householdId: string,
    month: Month,
    rows: EnvelopePlanRow[],
    /** The plan file's Income row, when it has one: the month's Expected income. */
    expectedIncome?: Cents,
  ): Promise<void>;
  /**
   * Sets a month's Expected income (null clears it: no limit on Planned).
   * Display only, like Planned: no other number changes.
   */
  setExpectedIncome(householdId: string, month: Month, amount: Cents | null): Promise<void>;

  /**
   * Sets an envelope's goal: changes its active goal, or adds one when it has
   * none. Never on a card's payment envelope. Display only: no budget math.
   */
  setGoal(householdId: string, envelopeId: string, goal: GoalDetails): Promise<void>;
  /** Archives a goal: it is kept but no longer shown, and the envelope can have a new one. */
  archiveGoal(goalId: string): Promise<void>;
  /** Removes a goal for good. */
  deleteGoal(goalId: string): Promise<void>;

  /**
   * Adds or updates a transaction. A new one's payee, or a changed payee,
   * joins the saved payees (see payees.ts).
   */
  saveTransaction(householdId: string, input: TransactionInput): Promise<void>;
  /**
   * Saves both sides of a transfer at once. Sides with an id update that
   * transaction (e.g. link an imported bank row); others are added. When
   * editing, a side the transfer no longer has is released: deleted if it
   * was typed in, kept as an Uncategorized row if it was imported.
   */
  saveTransfer(input: TransferInput): Promise<void>;
  /**
   * Marks Uncategorized inflows as Income in one step; anything else in the
   * list is left alone. Resolves to how many were marked.
   */
  markIncome(transactionIds: string[]): Promise<number>;
  /**
   * Marks transactions reconciled with the bank (or not) in one step.
   * Resolves to how many changed.
   */
  setReconciled(transactionIds: string[], reconciled: boolean): Promise<number>;
  /**
   * Finishes reconciling an open account to a bank statement, all or
   * nothing: marks the ticked transactions reconciled, then saves the
   * statement, but only when the reconciled balance on the end date equals
   * `balance` exactly and the end date is after the account's latest
   * statement (statements.ts finishProblem). Resolves to the statement's id.
   */
  finishStatement(
    accountId: string,
    endDate: IsoDate,
    balance: Cents,
    transactionIds: string[],
  ): Promise<string>;
  /** Removes an open account's latest statement; its transactions keep their reconciled mark. */
  undoStatement(statementId: string): Promise<void>;

  /** Adds a tag (name unique ignoring case); resolves to its id. */
  addTag(householdId: string, tag: TagDetails): Promise<string>;
  /** Renames a tag or changes its colour. */
  updateTag(tagId: string, tag: TagDetails): Promise<void>;
  /** Deletes a tag and takes it off every transaction. */
  deleteTag(tagId: string): Promise<void>;
  /**
   * Adds a tag to (`on`) or takes it off several transactions in one step.
   * Transactions already in that state, or already at the most tags, are
   * left alone. Resolves to how many changed.
   */
  tagTransactions(transactionIds: string[], tagId: string, on: boolean): Promise<number>;

  /**
   * Renames a saved payee and every transaction with its name (ignoring
   * case). A name another payee has already merges the two into one.
   */
  renamePayee(payeeId: string, name: string): Promise<void>;
  /**
   * Merges several saved payees (at least two, at most `MAX_PAYEE_MERGE`)
   * into one named `name`; every transaction with one of their names
   * (ignoring case) takes it. Another payee already named so joins in. The
   * payee kept is the one with the name, else the first.
   */
  mergePayees(payeeIds: string[], name: string): Promise<void>;
  /** Takes a payee off the saved list; its transactions keep their payee. */
  deletePayee(payeeId: string): Promise<void>;

  addIncomeRule(householdId: string, rule: NewIncomeRule): Promise<void>;
  deleteIncomeRule(ruleId: string): Promise<void>;
  /**
   * All or nothing: adds imported rows to an open account as Uncategorized,
   * skipping any whose import key the account already has, matches rows with
   * a `matchId` to that typed-in transaction (it takes the import key and
   * keeps the rest), and saves the column mapping on the account. Both kinds
   * are marked reconciled, except ones dated on or before the account's latest
   * statement, which keep the mark they had (`reconciledByImport`). A match
   * that no longer fits (edited, deleted or matched meanwhile) fails the
   * whole import. Resolves to how many rows were added or matched.
   */
  importTransactions(
    accountId: string,
    format: ImportFormat,
    rows: ImportedTransaction[],
  ): Promise<number>;
  /**
   * Deletes one transaction of any kind (a transfer's other side goes too, or
   * stays Uncategorized when imported). One from a bank file is voided: it is
   * no longer listed or counted, but keeps its import key, so the next import
   * does not add it again.
   */
  deleteTransaction(transactionId: string): Promise<void>;
  /**
   * The ticked-rows actions (batchEdits.ts), each all or nothing, resolving
   * to how many changed. Only basic transactions: in an open account, not a
   * transfer and not a split; a list naming any other (or one not found)
   * changes nothing. Deleted imported rows are voided (see deleteTransaction).
   */
  deleteTransactions(transactionIds: string[]): Promise<number>;
  /**
   * Moves typed-in transactions (no import key) to another open account of
   * the same kind, never dated before it opened. Envelopes and Income stay.
   */
  moveTransactions(transactionIds: string[], accountId: string): Promise<number>;
  /** Gives transactions a new date, never before their account opened. */
  redateTransactions(transactionIds: string[], date: IsoDate): Promise<number>;
  /**
   * Puts basic transactions wholly in one envelope (v0.67.0), replacing any
   * they had. Income, card credits and purchases on card debt are refused,
   * and so are a card's payment envelope and tracking accounts.
   */
  setTransactionsEnvelope(transactionIds: string[], envelopeId: string): Promise<number>;
  /**
   * Gives transactions one payee name (v0.67.0), trimmed, 1 to 200
   * characters. Any row in an open account: a transfer's side alone, a split
   * as a whole. The name is listed as a saved payee (not from a transfer).
   */
  setTransactionsPayee(transactionIds: string[], payee: string): Promise<number>;
  /**
   * Merges duplicates (transactionMerge.ts), all or nothing: one is kept and
   * takes what the others were given, and the others are voided (they keep
   * their import keys). Resolves to the id of the one kept.
   */
  mergeTransactions(transactionIds: string[]): Promise<string>;

  /** Everything in the household, read as one consistent snapshot (see backup.ts). */
  exportBackup(householdId: string): Promise<Backup>;

  /**
   * Emails the message to the owner (Manage → Send feedback), through the
   * send-feedback Edge Function. Only the text is sent; replies go to the
   * signed-in user's email.
   */
  sendFeedback(message: string): Promise<void>;
}

/** An error whose message is safe and useful to show the user. */
export class UserFacingError extends Error {}
