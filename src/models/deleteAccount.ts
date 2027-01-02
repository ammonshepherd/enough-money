/**
 * Delete account (v0.79.0, docs/proposals/delete-account.md): a person deletes
 * their sign-in and everything about them, after saying what happens to each
 * budget they own. Changes no budget math. The delete-account Edge Function
 * does the deleting; the database checks every rule here again.
 */
import type { BudgetSummary, HouseholdMember } from "./household";
import { formatLongDay, todayIso } from "./month";

/** The days an encrypted backup copy can outlive its budget: the bucket's lock, and a day. */
export const BACKUP_COPY_DAYS = 31;

/** Same messages as the database's delete_account_data. */
export const DELETE_ACCOUNT_MESSAGES = {
  changed: "Your budgets have changed. Go back and check them again.",
  notShared: "The person you chose no longer shares that budget. Go back and check again.",
  name: "Type the name of each budget you are deleting",
} as const;

/** One of the person's budgets, with the other people in it. */
export interface AccountBudget extends Pick<BudgetSummary, "id" | "name" | "role"> {
  others: HouseholdMember[];
}

/** What the page holds for one owned budget. */
export interface BudgetPlan {
  /** "delete", or the user id of the member who gets it; null until chosen. */
  fate: string | null;
  /** The name as typed, which deleting asks for. */
  typed: string;
}

export const DELETE = "delete";

/** What happens to one owned budget: deleted (its name typed) or given to a member. */
export type BudgetChoice =
  { householdId: string; name: string } | { householdId: string; giveTo: string };

/** A budget of one's own can only be deleted; a shared one waits for a choice. */
export const startingPlan = (budget: AccountBudget): BudgetPlan => ({
  fate: budget.others.length ? null : DELETE,
  typed: "",
});

/** Whether the typed name is the budget's, as Delete this budget checks it. */
export const nameMatches = (typed: string, name: string): boolean => typed.trim() === name.trim();

/**
 * What to send for the budgets the person owns (ones others own are left,
 * with nothing to choose), or null while one still needs a choice or its name.
 */
export function budgetChoices(
  budgets: readonly AccountBudget[],
  plans: Readonly<Record<string, BudgetPlan>>,
): BudgetChoice[] | null {
  const choices: BudgetChoice[] = [];
  for (const budget of budgets) {
    if (budget.role !== "owner") continue;
    const { fate, typed } = plans[budget.id] ?? startingPlan(budget);
    if (fate === null) return null;
    if (fate !== DELETE) choices.push({ householdId: budget.id, giveTo: fate });
    else if (nameMatches(typed, budget.name))
      choices.push({ householdId: budget.id, name: typed.trim() });
    else return null;
  }
  return choices;
}

/** The day by which the backup copies of budgets deleted now are gone ("Feb 2, 2027"). */
export function backupsGoneBy(now = new Date()): string {
  return formatLongDay(
    todayIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + BACKUP_COPY_DAYS)),
  );
}

/** localStorage keys that hold the device's last look, whoever is signed in. */
const DEVICE_LOOK = ["em.theme.device", "em.theme.colourVars"];

/**
 * Removes everything this device keeps about a person: every key with their
 * id in it (each setting and unsaved month plan has one per user) and the
 * look last used here.
 */
export function forgetPerson(
  storage: Pick<Storage, "key" | "length" | "removeItem"> | null,
  userId: string,
): void {
  try {
    if (!storage) return;
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
    for (const key of keys) {
      if (key?.startsWith("em.") && (key.includes(userId) || DEVICE_LOOK.includes(key))) {
        storage.removeItem(key);
      }
    }
  } catch {
    // Blocked storage holds nothing.
  }
}
