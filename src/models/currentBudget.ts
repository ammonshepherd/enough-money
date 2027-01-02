/**
 * Which budget is open on this device (v0.77.0): the household's id in
 * localStorage, one key per user, never in Supabase, so two people (or a
 * phone and a laptop) can look at different budgets at once. Nothing saved,
 * an unreadable value or a budget that is gone means the newest one opens
 * (`load` without an id).
 */
import type { KeyValueStorage } from "./collapsedGroups";

export const currentBudgetKey = (userId: string) => `em.budget.open.${userId}`;

/** The id of the budget last open here, or null. */
export function loadCurrentBudget(storage: KeyValueStorage | null, userId: string): string | null {
  try {
    return storage?.getItem(currentBudgetKey(userId)) || null;
  } catch {
    return null;
  }
}

/** Remembers the open budget. Failures are ignored: it lasts until the page closes. */
export function saveCurrentBudget(
  storage: KeyValueStorage | null,
  userId: string,
  householdId: string,
): void {
  try {
    storage?.setItem(currentBudgetKey(userId), householdId);
  } catch {
    // Storage full or blocked.
  }
}
