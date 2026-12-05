/**
 * Saved payees: the household's list of payee names, offered as suggestions
 * while typing a payee in the transaction form. A transaction keeps its
 * payee as text; the list only remembers names. A payee typed in the form
 * joins the list (the database does it as the transaction is saved; see
 * `remembersPayee`); imported bank descriptions and transfers do not.
 * Renaming a payee renames it on its transactions too, and so does merging
 * several into one (v0.58.0); deleting one only takes it off the list.
 * Payees change no budget math.
 */
import { UserFacingError } from "./dataStore";
import type { Transaction } from "./types";

export interface Payee {
  id: string;
  name: string;
}

/** Same as a transaction's payee. */
export const MAX_PAYEE_NAME = 200;

/** How many suggestions the form shows at most. */
export const MAX_PAYEE_SUGGESTIONS = 8;

/** Names are compared ignoring case and spaces at the ends. */
export const payeeKey = (name: string) => name.trim().toLocaleLowerCase();

/** The name as it will be saved; throws a message to show when it cannot be. */
export function cleanPayeeName(name: string): string {
  const clean = name.trim();
  if (!clean) throw new UserFacingError("Give the payee a name.");
  if (clean.length > MAX_PAYEE_NAME) {
    throw new UserFacingError(`A payee name is at most ${MAX_PAYEE_NAME} characters.`);
  }
  return clean;
}

/**
 * Whether saving a transaction adds its payee to the list (the database's
 * `remember_payee` trigger): a typed transaction (`previous` undefined, not
 * imported) or one whose payee changed, never a transfer or a blank payee.
 */
export function remembersPayee(
  tx: Pick<Transaction, "payee" | "isTransfer">,
  previous: Pick<Transaction, "payee"> | undefined,
  imported = false,
): boolean {
  if (tx.isTransfer || tx.payee.trim() === "") return false;
  return previous === undefined ? !imported : previous.payee !== tx.payee;
}

/** The payee with this name (ignoring case), if any; `exceptId` is skipped. */
export const findPayee = (payees: Payee[], name: string, exceptId?: string): Payee | undefined =>
  payees.find((p) => p.id !== exceptId && payeeKey(p.name) === payeeKey(name));

/** How many payees one merge takes at most (as `merge_payees`). */
export const MAX_PAYEE_MERGE = 500;

/** Throws a message to show when these payees cannot be merged in one step. */
export function checkPayeeMerge(payeeIds: string[]): void {
  const count = new Set(payeeIds).size;
  if (count < 2) throw new UserFacingError("Choose at least two payees to merge.");
  if (count > MAX_PAYEE_MERGE) {
    throw new UserFacingError(`Merge at most ${MAX_PAYEE_MERGE} payees at once.`);
  }
}

/** What merging payees does (as `merge_payees`). */
export interface PayeeMerge {
  /** The name they all take. */
  name: string;
  /** Every payee merged: those chosen, plus another that already has the name. */
  payees: Payee[];
  /** The payee left on the list: the one with the name, else the first chosen. */
  keep: Payee;
}

/**
 * Works out a merge of the chosen payees into `name` (cleaned). Throws a
 * message to show when it cannot be done.
 */
export function planPayeeMerge(all: Payee[], payeeIds: string[], name: string): PayeeMerge {
  checkPayeeMerge(payeeIds);
  const clean = cleanPayeeName(name);
  const chosen = [...new Set(payeeIds)].map((id) => all.find((p) => p.id === id));
  if (chosen.some((p) => !p)) throw new UserFacingError("Payee not found");
  const payees = chosen as Payee[];
  const named = findPayee(all, clean);
  if (named && !payees.includes(named)) payees.push(named);
  return { name: clean, payees, keep: named ?? payees[0]! };
}

/**
 * The household's payees and transactions after a merge: the others leave
 * the list, the one kept takes the name, and so does every transaction
 * carrying one of their names (ignoring case).
 */
export function applyPayeeMerge<P extends Payee, T extends Pick<Transaction, "payee">>(
  merge: PayeeMerge,
  payees: P[],
  transactions: T[],
): { payees: P[]; transactions: T[] } {
  const gone = new Set(merge.payees.filter((p) => p.id !== merge.keep.id).map((p) => p.id));
  const keys = new Set([...merge.payees.map((p) => payeeKey(p.name)), payeeKey(merge.name)]);
  return {
    payees: payees
      .filter((p) => !gone.has(p.id))
      .map((p) => (p.id === merge.keep.id ? { ...p, name: merge.name } : p)),
    transactions: transactions.map((t) =>
      keys.has(payeeKey(t.payee)) && t.payee !== merge.name ? { ...t, payee: merge.name } : t,
    ),
  };
}

/** Alphabetical, ignoring case. */
export const sortPayees = <T extends Payee>(payees: T[]): T[] =>
  [...payees].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

/** How many transactions carry each payee name (by `payeeKey`). */
export function payeeUseCounts(
  transactions: (Pick<Transaction, "payee"> & { voided?: boolean })[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const tx of transactions) {
    // A voided row (merged away, see transactionMerge.ts) is not a use.
    if (tx.voided) continue;
    const key = payeeKey(tx.payee);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * The payees to suggest for what is typed: names containing it (ignoring
 * case), those starting with it first, then the most used, then A–Z. None
 * until something is typed, and none that is exactly what is typed (there
 * is nothing left to pick).
 */
export function suggestPayees(
  payees: Payee[],
  counts: Map<string, number>,
  typed: string,
  limit = MAX_PAYEE_SUGGESTIONS,
): Payee[] {
  const query = payeeKey(typed);
  if (!query) return [];
  const exact = typed.trim();
  return payees
    .filter((p) => p.name !== exact && payeeKey(p.name).includes(query))
    .map((p) => ({
      payee: p,
      starts: payeeKey(p.name).startsWith(query),
      uses: counts.get(payeeKey(p.name)) ?? 0,
    }))
    .sort(
      (a, b) =>
        Number(b.starts) - Number(a.starts) ||
        b.uses - a.uses ||
        a.payee.name.localeCompare(b.payee.name, undefined, { sensitivity: "base" }),
    )
    .slice(0, limit)
    .map((s) => s.payee);
}
