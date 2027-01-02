/**
 * Copying a budget's setup into a new one (v0.77.0,
 * docs/proposals/multiple-budgets.md): the open budget's backup, made
 * smaller, which `createBudget` then loads like any file. Accounts and
 * envelopes come along; transactions and everything planned or assigned
 * stay behind. No new budget math: opening balances are `accountBalance`.
 *
 * Every list and field is written out and typed `Required`, so adding one to
 * the backup stops this file compiling until someone decides whether a copy
 * keeps it.
 */
import { asDebt, type Cents } from "./money";
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  type Backup,
  type BackupAccount,
  type BackupEnvelope,
} from "./backup";
import { accountBalance } from "./budgetMath";
import type { BudgetData, IsoDate } from "./types";

/** What the New budget form says a copy will start with. */
export interface CopyPreview {
  /** In the budget's bank accounts that day: what starts as Available to Assign. */
  toAssign: Cents;
  /** Cards that owe something that day, with what they owe (negative: debt). */
  cards: { name: string; owed: Cents }[];
  /** Transactions on or after that day, which are not copied. */
  later: number;
}

/**
 * What an account holds the morning of `startsOn`. One opened later holds
 * its own opening balance, since nothing is dated before an account opens.
 */
const openingBalance = (data: BudgetData, accountId: string, startsOn: IsoDate) =>
  accountBalance(accountId, data, { before: startsOn });

export function copyPreview(data: BudgetData, startsOn: IsoDate): CopyPreview {
  const open = data.accounts.filter((a) => a.closedAt === null);
  const ids = new Set(open.map((a) => a.id));
  return {
    toAssign: open
      .filter((a) => a.onBudget && a.type !== "credit_card")
      .reduce((sum, a) => sum + openingBalance(data, a.id, startsOn), 0),
    cards: open
      .filter((a) => a.type === "credit_card")
      .map((a) => ({ name: a.name, owed: asDebt(-openingBalance(data, a.id, startsOn)) }))
      .filter((c) => c.owed < 0),
    later: data.transactions.filter((t) => !t.voided && ids.has(t.accountId) && t.date >= startsOn)
      .length,
  };
}

/**
 * The backup a copied budget starts from. Left out besides transactions and
 * month records: closed accounts with their payment envelopes and income
 * rules, archived goals, and goals whose date had passed by `startsOn`.
 * `data` is the same budget as `backup`, as the app holds it.
 */
export function copySetup(backup: Backup, data: BudgetData, startsOn: IsoDate): Backup {
  const accounts = backup.accounts.filter((a) => a.closed_at === null);
  const accountIds = new Set(accounts.map((a) => a.id));
  const keepsAccount = (id: string | null) => id === null || accountIds.has(id);
  const envelopes = backup.categories.filter((e) => keepsAccount(e.card_account_id));
  const envelopeIds = new Set(envelopes.map((e) => e.id));
  // A group that held only closed cards' payment envelopes would be left empty.
  const emptied = new Set(
    backup.categories.filter((e) => !envelopeIds.has(e.id)).map((e) => e.group_id),
  );
  envelopes.forEach((e) => emptied.delete(e.group_id));

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exported_at: backup.exported_at,
    app_version: backup.app_version ?? "",
    household: { name: backup.household.name },
    accounts: accounts.map((a): Required<BackupAccount> => ({
      id: a.id,
      name: a.name,
      type: a.type,
      opening_balance: openingBalance(data, a.id, startsOn),
      opening_date: a.opening_date > startsOn ? a.opening_date : startsOn,
      on_budget: a.on_budget,
      closed_at: null,
      import_format: a.import_format,
      created_at: a.created_at,
    })),
    category_groups: backup.category_groups.filter((g) => !emptied.has(g.id)),
    categories: envelopes.map((e): Required<BackupEnvelope> => ({
      id: e.id,
      group_id: e.group_id,
      name: e.name,
      position: e.position,
      card_account_id: e.card_account_id,
      due_day: e.due_day ?? null,
      due_repeat: e.due_repeat ?? null,
      due_every: e.due_every ?? null,
      due_day2: e.due_day2 ?? null,
      due_on: e.due_on ?? null,
      created_at: e.created_at,
    })),
    category_months: [],
    transactions: [],
    transaction_allocations: [],
    income_rules: backup.income_rules.filter((r) => keepsAccount(r.account_id)),
    tags: backup.tags ?? [],
    transaction_tags: [],
    envelope_goals: (backup.envelope_goals ?? []).filter(
      (g) =>
        g.archived_at === null &&
        envelopeIds.has(g.category_id) &&
        (g.goal_date === null || !!g.repeat_months || g.goal_date >= startsOn),
    ),
    payees: backup.payees ?? [],
    month_plans: [],
    account_statements: [],
  } satisfies Required<Backup>;
}

/**
 * A name for the new budget: last year's year in it becomes this one's
 * ("Smith Family 2026" → "Smith Family 2027"), else the name with the year
 * added. `taken` are the user's budgets' names; one already used gets "(2)".
 */
export function newBudgetName(current: string, startsOn: IsoDate, taken: string[]): string {
  const year = startsOn.slice(0, 4);
  const base = /\b20\d\d\b/.test(current)
    ? current.replace(/\b20\d\d\b(?!.*\b20\d\d\b)/, year)
    : `${current.slice(0, 90)} ${year}`;
  return freeName(base, taken);
}

/** The backup's own name, or "⟨name⟩ (restored)" when a budget already has it. */
export function restoredName(name: string, taken: string[]): string {
  const used = new Set(taken);
  return used.has(name) ? freeName(`${name.slice(0, 85)} (restored)`, taken) : name;
}

function freeName(base: string, taken: string[]): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base} (${n})`)) n++;
  return `${base} (${n})`;
}
