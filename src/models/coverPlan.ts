/**
 * The cover prompt's plan: when saving a transaction would push an envelope
 * below $0.00, what to offer and in what order (CLAUDE.md → Rules), and the
 * month changes each answer makes. Pure: the transaction controller
 * (`useTransactionEntry`) asks for the next plan and saves the covers.
 */
import {
  budgetWith,
  buildBudgetMonth,
  coverSources,
  givable,
  releaseCutsFor,
  takenBackShortfalls,
  transactionShortfalls,
  type EnvelopeMonthChange,
  type PendingTransaction,
  type ReleaseCut,
  type TransactionShortfall,
} from "./budgetMath";
import { UserFacingError, type TransactionInput } from "./dataStore";
import { monthName, type Month } from "./month";
import { centsToInput, formatCents, parseCents, type Cents } from "./money";
import { transferPartner, type TransferInput } from "./transfers";
import type { BudgetData, Transaction } from "./types";

/** What saving will do: one transaction, both sides of a transfer, or deleting one (v0.72.0). */
export type PendingSave =
  | { kind: "transaction"; input: TransactionInput }
  | { kind: "transfer"; input: TransferInput }
  | { kind: "delete"; tx: Transaction };

/**
 * Where a part of a shortfall can come from: this envelope's own Saved, what
 * later months still have unspent of it, Available to Assign, or (any other
 * id) another envelope.
 */
export const SAVED = "saved";
export const LATER = "later";
export const AVAILABLE = "available";

/** A place the cover prompt offers, and the most it can give. */
export interface CoverPlace {
  /** SAVED, LATER, AVAILABLE or an envelope's id. */
  id: string;
  name: string;
  has: Cents;
}

/** One part of a cover: this much from this place. */
export interface CoverPart {
  from: string;
  amount: Cents;
}

/** How one short envelope was covered, before anything is saved. */
export interface Cover {
  envelopeId: string;
  month: Month;
  parts: CoverPart[];
  /** What later months release less, when LATER is one of the parts. */
  releaseCuts: ReleaseCut[];
}

/**
 * The cover prompt shown when a transaction would overdraw an envelope, or
 * when changing or deleting one takes money back from an envelope that has
 * already used it (`takesBack`). A
 * split can overdraw several: they are covered one at a time, and nothing
 * is saved until the last one is covered.
 */
export interface CoverPlan extends TransactionShortfall {
  save: PendingSave;
  /** Envelopes of this save already covered (applied when saving). */
  covered: Cover[];
  /** How many more envelopes still need covering after this one. */
  moreShort: number;
  /** The change takes back money the transaction gave the envelope (see takenBackShortfalls). */
  takesBack: boolean;
  /** A card's payment envelope: a payment it cannot cover is never Uncategorized. */
  isCardPayment: boolean;
  /** A purchase on a credit card: one nothing can cover can be put on card debt. */
  isCardPurchase: boolean;
  envelopeName: string;
  /**
   * Every place with something to give, in the order the prompt suggests
   * them. Empty when all of them together cannot cover the shortfall.
   */
  places: CoverPlace[];
  /**
   * A card's payment envelope with Saved to release: that money was set aside
   * to pay the card, so it is always used first (v0.64.0).
   */
  savedFirst: boolean;
}

/** What saving adds or changes, as the budget math sees it. */
export function pendingOf(save: PendingSave): PendingTransaction[] {
  if (save.kind === "delete") return [];
  return save.kind === "transaction"
    ? [{ ...save.input, isTransfer: false }]
    : save.input.sides.map((side) => ({
        ...side,
        allocations: [],
        isTransfer: true,
        isIncome: false,
      }));
}

/**
 * Transactions the save takes out of the budget: the one deleted, and the
 * other side of a transfer it undoes. An imported other side stays as an
 * Uncategorized row, which gives no envelope anything, so it is left out too.
 */
export function removedBy(data: BudgetData, save: PendingSave): string[] {
  if (save.kind === "transfer") {
    const { transferId, sides } = save.input;
    if (transferId === null) return [];
    return data.transactions
      .filter((t) => t.transferId === transferId && !sides.some((side) => side.id === t.id))
      .map((t) => t.id);
  }
  const tx =
    save.kind === "delete" ? save.tx : data.transactions.find((t) => t.id === save.input.id);
  const partner = tx && transferPartner(data, tx);
  return [...(save.kind === "delete" ? [save.tx.id] : []), ...(partner ? [partner.id] : [])];
}

/** Month changes that make the given covers, in the order they are saved. */
export function coverChanges(covers: readonly Cover[]): EnvelopeMonthChange[] {
  return covers.flatMap(({ envelopeId, month, parts, releaseCuts }) =>
    parts.flatMap(({ from, amount }): EnvelopeMonthChange[] => {
      if (from === SAVED) return [{ envelopeId, month, released: amount }];
      if (from === LATER) {
        return releaseCuts.map((cut) => ({ envelopeId, month: cut.month, released: -cut.amount }));
      }
      const assigned = { envelopeId, month, assigned: amount };
      return from === AVAILABLE
        ? [assigned]
        : [{ envelopeId: from, month, assigned: -amount }, assigned];
    }),
  );
}

/**
 * The cover prompt for the next envelope the save would overdraw once the
 * covers so far are made, or null when nothing is short any more. Other
 * envelopes are offered as they would be after the save, so an envelope
 * this split also spends from only offers what it has left.
 */
export function planCover(data: BudgetData, save: PendingSave, covered: Cover[]): CoverPlan | null {
  const pending = pendingOf(save);
  const changes = coverChanges(covered);
  const removed = removedBy(data, save);
  const after = budgetWith(data, pending, changes, removed);
  const spending = transactionShortfalls(budgetWith(data, [], changes, removed), pending);
  const changed = new Set([...removed, ...pending.flatMap((p) => p.id ?? [])]);
  // An envelope short both ways is asked about again once its spending is covered.
  const takenBack = takenBackShortfalls(data, after, changed).filter(
    (t) => !spending.some((s) => s.envelopeId === t.envelopeId),
  );
  const [short, ...rest] = [...spending, ...takenBack];
  if (!short) return null;
  const view = buildBudgetMonth(after, short.month);
  const envelope = data.envelopes.find((e) => e.id === short.envelopeId);
  const isCardPayment = Boolean(envelope?.cardAccountId);
  const envelopeName = envelope?.name ?? "This envelope";
  const giving = short.later.filter((m) => m.canGive > 0).map((m) => m.month);
  const places = [
    { id: LATER, name: `${envelopeName} in ${monthNames(giving)}`, has: short.laterGives },
    { id: AVAILABLE, name: "Available to Assign", has: view.assignable },
    { id: SAVED, name: `${possessive(envelopeName)} Saved`, has: short.fromSaved },
    ...coverSources(view, short.envelopeId).map((e) => ({
      id: e.id,
      name: e.name,
      has: givable(e),
    })),
  ].filter((place) => place.has > 0);
  return {
    ...short,
    save,
    covered,
    moreShort: rest.length,
    takesBack: spending.length === 0,
    isCardPayment,
    isCardPurchase:
      save.kind === "transaction" &&
      save.input.amount < 0 &&
      data.accounts.find((a) => a.id === save.input.accountId)?.type === "credit_card",
    envelopeName,
    places: places.reduce((sum, p) => sum + p.has, 0) >= short.shortfall ? places : [],
    savedFirst: isCardPayment && short.fromSaved > 0,
  };
}

/** "Food" → "Food’s", "Gifts" → "Gifts’". */
export const possessive = (name: string): string => name + (/s$/i.test(name) ? "’" : "’s");

/** Month names joined for a sentence: "November", "November and December". */
export function monthNames(months: readonly Month[]): string {
  const names = months.map(monthName);
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * A card payment its payment envelope's own Saved covers in full (and not a
 * later month's shortfall): released without asking (v0.64.0).
 */
export const quietRelease = (plan: CoverPlan): boolean => plan.savedFirst && plan.stillShort === 0;

/**
 * The cover prompt the user must answer next (see planCover), or null, with
 * every cover made so far. A card payment that its payment envelope's own
 * Saved covers needs no prompt (v0.64.0): that Saved was set aside for the
 * card, and a card's row shows it only inside Available to pay, so it is
 * released quietly.
 */
export function nextCover(
  data: BudgetData,
  save: PendingSave,
  covered: Cover[],
): { plan: CoverPlan | null; covered: Cover[] } {
  let plan = planCover(data, save, covered);
  while (plan && quietRelease(plan)) {
    covered = [...covered, coverFor(plan, [{ from: SAVED, amount: plan.fromSaved }])];
    plan = planCover(data, save, covered);
  }
  return { plan, covered };
}

/** One line of the cover prompt as typed: a place ("" = not chosen yet) and an amount. */
export interface CoverLine {
  from: string;
  amount: string;
}

/** Cents a typed line amount stands for; 0 while it is blank or not a number yet. */
const lineCents = (line: CoverLine): Cents => Math.max(0, parseCents(line.amount) ?? 0);

/** How much of the shortfall the lines leave uncovered (negative = too much). */
export function leftToCover(plan: CoverPlan, lines: readonly CoverLine[]): Cents {
  return lines.reduce((left, line) => left - lineCents(line), plan.shortfall);
}

/** A line from `from`, filled in with the most it can give toward `left`. */
export function lineFrom(plan: CoverPlan, from: string, left: Cents): CoverLine {
  const has = plan.places.find((place) => place.id === from)?.has ?? 0;
  return { from, amount: centsToInput(Math.min(has, Math.max(0, left))) };
}

/**
 * The lines the prompt opens with, in CLAUDE.md order. Available to Assign
 * covering it all leaves Saved alone, unless later months still have money to
 * give back, which uses none. Otherwise Saved, then those months, then the
 * first place that covers the rest (Available to Assign before envelopes).
 * When no single place does, the rest is left for the user to choose.
 */
export function suggestedLines(plan: CoverPlan): CoverLine[] {
  const has = (id: string) => plan.places.find((place) => place.id === id)?.has ?? 0;
  if (plan.laterGives === 0 && !plan.savedFirst && has(AVAILABLE) >= plan.shortfall) {
    return [lineFrom(plan, AVAILABLE, plan.shortfall)];
  }
  const lines: CoverLine[] = [];
  for (const id of [SAVED, LATER]) {
    if (has(id) > 0) lines.push(lineFrom(plan, id, leftToCover(plan, lines)));
  }
  const left = leftToCover(plan, lines);
  const rest = plan.places.find((p) => p.id !== SAVED && p.id !== LATER && p.has >= left);
  return left > 0 && rest ? [...lines, lineFrom(plan, rest.id, left)] : lines;
}

/** The parts the lines stand for, or what is wrong with them, said to the user. */
export function partsOf(lines: readonly CoverLine[]): CoverPart[] {
  return lines.map((line) => {
    if (!line.from) throw new UserFacingError("Choose where the rest of the money comes from.");
    if (parseCents(line.amount) === null) throw new UserFacingError("Enter an amount like 12.34.");
    return { from: line.from, amount: lineCents(line) };
  });
}

/**
 * The cover that takes `parts` (each place once), all of the shortfall and no
 * more. Throws when a place has less than is taken from it, when the parts do
 * not add up, or when a card payment leaves its own Saved unused.
 */
export function coverFor(plan: CoverPlan, parts: readonly CoverPart[]): Cover {
  for (const { from, amount } of parts) {
    const place = plan.places.find((p) => p.id === from);
    if (!place || parts.filter((p) => p.from === from).length > 1) {
      throw new UserFacingError("Choose each place once.");
    }
    if (amount <= 0) throw new UserFacingError("Enter an amount above $0.00.");
    if (amount > place.has) {
      throw new UserFacingError(`${place.name} has ${formatCents(place.has)}.`);
    }
  }
  const left = parts.reduce((sum, part) => sum - part.amount, plan.shortfall);
  if (left > 0) throw new UserFacingError(`${formatCents(left)} is still to cover.`);
  if (left < 0) throw new UserFacingError(`That is ${formatCents(-left)} too much.`);
  const amountFrom = (id: string) => parts.find((part) => part.from === id)?.amount ?? 0;
  if (plan.savedFirst && amountFrom(SAVED) !== plan.fromSaved) {
    throw new UserFacingError(`${possessive(plan.envelopeName)} own Saved is used first.`);
  }
  return {
    envelopeId: plan.envelopeId,
    month: plan.month,
    parts: [...parts],
    releaseCuts: amountFrom(LATER) > 0 ? releaseCutsFor(plan, amountFrom(LATER)) : [],
  };
}
