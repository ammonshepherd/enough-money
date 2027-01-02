/**
 * Which envelope groups are collapsed on the Budget page: a per-device
 * preference, kept in localStorage (never in Supabase) as a JSON array of
 * group ids, one key per user and budget (since v0.77.0; per user before), so
 * two people sharing a device, and a person's several budgets, keep their own.
 * Any storage failure or corrupt value means "all expanded".
 */

/** The part of `Storage` used here, so tests can pass a fake. */
export type KeyValueStorage = Pick<Storage, "getItem" | "setItem">;

export const collapsedGroupsKey = (userId: string, householdId: string) =>
  `em.budget.collapsedGroups.${userId}.${householdId}`;

/** Where they were kept before v0.77.0; read until this budget's are saved. */
export const oldCollapsedGroupsKey = (userId: string) => `em.budget.collapsedGroups.${userId}`;

/** The browser's localStorage, or null where it cannot even be reached. */
export function browserStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The collapsed group ids saved for this budget; empty when none or unreadable. */
export function loadCollapsedGroups(
  storage: KeyValueStorage | null,
  userId: string,
  householdId: string,
): string[] {
  try {
    const value: unknown = JSON.parse(
      storage?.getItem(collapsedGroupsKey(userId, householdId)) ??
        storage?.getItem(oldCollapsedGroupsKey(userId)) ??
        "[]",
    );
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Saves the collapsed group ids, leaving out any that no longer match a
 * group (deleted groups). Failures are ignored: the page keeps working.
 */
export function saveCollapsedGroups(
  storage: KeyValueStorage | null,
  userId: string,
  householdId: string,
  collapsed: Iterable<string>,
  groupIds: Iterable<string>,
): void {
  const existing = new Set(groupIds);
  const ids = [...new Set(collapsed)].filter((id) => existing.has(id));
  try {
    storage?.setItem(collapsedGroupsKey(userId, householdId), JSON.stringify(ids));
  } catch {
    // Storage full or blocked: the state lasts until the page closes.
  }
}
