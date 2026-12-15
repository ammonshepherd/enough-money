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
  transactionShortfalls,
  type EnvelopeMonthChange,
  type PendingTransaction,
  type ReleaseCut,
  type TransactionShortfall,
} from "./budgetMath";
import { UserFacingError, type TransactionInput } from "./dataStore";
import type { Month } from "./month";
import type { Cents } from "./money";
import type { TransferInput } from "./transfers";
import type { BudgetData } from "./types";

/** What saving will do: one transaction, or both sides of a transfer. */
export type PendingSave =
  { kind: "transaction"; input: TransactionInput } | { kind: "transfer"; input: TransferInput };

/**
 * How to cover the shortfall: Available to Assign (the whole shortfall when
 * it can, else what Saved leaves), "saved" (only Saved, when it covers it
 * all), another envelope (after releasing Saved), or (when only later months
 * are short) releasing less in those months.
 */
export type CoverChoice =
  { fromEnvelopeId: string } | { releaseCuts: ReleaseCut[] } | "available" | "saved" | null;

/** How one short envelope was covered, before anything is saved. */
export interface Cover {
  envelopeId: string;
  month: Month;
  fromSaved: Cents;
  stillShort: Cents;
  /** Where stillShort came from (null when nothing was left after Saved). */
  choice: Exclude<CoverChoice, "saved">;
}

/**
 * The cover prompt shown when a transaction would overdraw an envelope. A
 * split can overdraw several: they are covered one at a time, and nothing
 * is saved until the last one is covered.
 */
export interface CoverPlan extends TransactionShortfall {
  save: PendingSave;
  /** Envelopes of this save already covered (applied when saving). */
  covered: Cover[];
  /** How many more envelopes still need covering after this one. */
  moreShort: number;
  /** A card's payment envelope: a payment it cannot cover is never Uncategorized. */
  isCardPayment: boolean;
  /**
   * A card's payment envelope with Saved to release (v0.64.0): releasing
   * its Saved is offered first, before Available to Assign, even for a new
   * transaction, since that money was set aside to pay the card.
   */
  savedFirst: boolean;
  /** A purchase on a credit card: one nothing can cover can be put on card debt. */
  isCardPurchase: boolean;
  envelopeName: string;
  /** Step 2 choices: envelopes with enough Remaining this month. */
  sources: { id: string; name: string; remaining: number }[];
  /** Available to Assign can cover what is still short after releasing Saved. */
  canUseAvailable: boolean;
  /**
   * A new transaction (not an edit): Available to Assign comes first when it
   * can cover (after an undo of later months' releases, when offered).
   */
  isNew: boolean;
  /**
   * A new transaction and Available to Assign can cover the whole
   * shortfall, so no Saved is released when it is chosen.
   */
  availableCoversAll: boolean;
  available: number;
}

/** What saving adds or changes, as the budget math sees it. */
export function pendingOf(save: PendingSave): PendingTransaction[] {
  return save.kind === "transaction"
    ? [{ ...save.input, isTransfer: false }]
    : save.input.sides.map((side) => ({
        ...side,
        allocations: [],
        isTransfer: true,
        isIncome: false,
      }));
}

/** Month changes that make the given covers, in the order they are saved. */
export function coverChanges(covers: readonly Cover[]): EnvelopeMonthChange[] {
  return covers.flatMap(({ envelopeId, month, fromSaved, stillShort, choice }) => {
    const changes: EnvelopeMonthChange[] = [];
    if (fromSaved > 0) changes.push({ envelopeId, month, released: fromSaved });
    if (stillShort === 0 || !choice) return changes;
    if (typeof choice === "object" && "releaseCuts" in choice) {
      for (const cut of choice.releaseCuts) {
        changes.push({ envelopeId, month: cut.month, released: -cut.amount });
      }
      return changes;
    }
    if (choice !== "available") {
      changes.push({ envelopeId: choice.fromEnvelopeId, month, assigned: -stillShort });
    }
    changes.push({ envelopeId, month, assigned: stillShort });
    return changes;
  });
}

/**
 * The cover prompt for the next envelope the save would overdraw once the
 * covers so far are made, or null when nothing is short any more. Other
 * envelopes are offered as they would be after the save, so an envelope
 * this split also spends from only offers what it has left.
 */
export function planCover(
  data: BudgetData,
  save: PendingSave,
  covered: Cover[],
  isNew: boolean,
): CoverPlan | null {
  const pending = pendingOf(save);
  const changes = coverChanges(covered);
  const [short, ...rest] = transactionShortfalls(budgetWith(data, [], changes), pending);
  if (!short) return null;
  const view = buildBudgetMonth(budgetWith(data, pending, changes), short.month);
  const envelope = data.envelopes.find((e) => e.id === short.envelopeId);
  const isCardPayment = Boolean(envelope?.cardAccountId);
  return {
    ...short,
    save,
    covered,
    moreShort: rest.length,
    isCardPayment,
    savedFirst: isCardPayment && short.fromSaved > 0,
    isCardPurchase:
      save.kind === "transaction" &&
      save.input.amount < 0 &&
      data.accounts.find((a) => a.id === save.input.accountId)?.type === "credit_card",
    envelopeName: envelope?.name ?? "This envelope",
    sources:
      short.stillShort > 0
        ? coverSources(view, short.envelopeId, short.stillShort).map((e) => ({
            id: e.id,
            name: e.name,
            remaining: givable(e),
          }))
        : [],
    canUseAvailable: short.stillShort > 0 && short.stillShort <= view.assignable,
    isNew,
    availableCoversAll: isNew && short.shortfall <= view.assignable,
    available: view.assignable,
  };
}

/**
 * A card payment its payment envelope's own Saved covers in full (and not a
 * later month's shortfall): released without asking (v0.64.0).
 */
export const quietRelease = (plan: CoverPlan): boolean =>
  plan.isCardPayment && !plan.releaseCuts && plan.fromSaved > 0 && plan.stillShort === 0;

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
  isNew: boolean,
): { plan: CoverPlan | null; covered: Cover[] } {
  let plan = planCover(data, save, covered, isNew);
  while (plan && quietRelease(plan)) {
    const { envelopeId, month, fromSaved } = plan;
    covered = [...covered, { envelopeId, month, fromSaved, stillShort: 0, choice: null }];
    plan = planCover(data, save, covered, isNew);
  }
  return { plan, covered };
}

/**
 * The cover an answer to the prompt makes, in CLAUDE.md order: Available
 * to Assign covering the whole shortfall leaves Saved alone; any other
 * choice releases this envelope's Saved first and covers only the rest.
 * Throws when the answer leaves money uncovered.
 */
export function coverFor(plan: CoverPlan, choice: CoverChoice): Cover {
  if (plan.stillShort > 0 && !choice) {
    throw new UserFacingError("Choose where the rest of the money comes from.");
  }
  if (choice === "saved" && plan.stillShort > 0) {
    throw new UserFacingError("Saved can’t cover all of this. Choose where the rest comes from.");
  }
  const allFromAvailable = choice === "available" && plan.availableCoversAll;
  return {
    envelopeId: plan.envelopeId,
    month: plan.month,
    fromSaved: allFromAvailable ? 0 : plan.fromSaved,
    stillShort: allFromAvailable ? plan.shortfall : plan.stillShort,
    choice: choice === "saved" ? null : choice,
  };
}
