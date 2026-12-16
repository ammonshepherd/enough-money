import { describe, expect, it } from "vitest";
import type { CardPaymentInfo } from "./budgetMath";
import { cardPaymentAmount, cardPaymentDefaults } from "./payCard";
import type { Account, BudgetData, Transaction } from "./types";

function account(partial: Partial<Account> & Pick<Account, "id">): Account {
  return {
    name: partial.id,
    type: "checking",
    openingBalance: 0,
    openingDate: "2026-10-01",
    onBudget: true,
    closedAt: null,
    importFormat: null,
    ...partial,
  };
}

function tx(partial: Partial<Transaction> & Pick<Transaction, "id" | "amount">): Transaction {
  return {
    accountId: "visa",
    date: "2026-10-10",
    payee: "",
    memo: "",
    isTransfer: false,
    isIncome: false,
    onCardDebt: false,
    transferId: null,
    voided: false,
    allocations: [],
    importKey: null,
    reconciled: false,
    tagIds: [],
    ...partial,
  };
}

/** Both sides of a payment of `cents` from `from` to the visa card. */
const paid = (id: string, from: string, date: string, cents: number, payee = ""): Transaction[] => [
  tx({
    id: `${id}-out`,
    accountId: from,
    date,
    amount: -cents,
    payee,
    isTransfer: true,
    transferId: id,
  }),
  tx({ id: `${id}-in`, accountId: "visa", date, amount: cents, isTransfer: true, transferId: id }),
];

function budget(accounts: Account[], transactions: Transaction[]): BudgetData {
  return {
    household: { id: "h", name: "Home", setupStep: "done" },
    incomeRules: [],
    tags: [],
    goals: [],
    payees: [],
    accounts,
    groups: [],
    envelopes: [],
    monthPlans: [],
    statements: [],
    envelopeMonths: [],
    transactions,
  };
}

const visa = account({ id: "visa", type: "credit_card" });
const checking = account({ id: "checking" });
const savings = account({ id: "savings" });

describe("cardPaymentDefaults", () => {
  it("picks the account on the other side of the card's latest payment", () => {
    const data = budget(
      [checking, savings, visa],
      [
        ...paid("p1", "checking", "2026-10-01", 5000, "Old payee"),
        ...paid("p2", "savings", "2026-10-20", 5000, " Visa autopay "),
      ],
    );
    expect(cardPaymentDefaults(data, "visa")).toEqual({
      fromAccountId: "savings",
      payee: "Visa autopay",
    });
  });

  it("skips voided payments and accounts that are closed or off budget", () => {
    const closed = account({ id: "old", closedAt: "2026-10-25" });
    const tracking = account({ id: "loan", onBudget: false });
    const voided = paid("p3", "savings", "2026-10-28", 5000).map((t) => ({ ...t, voided: true }));
    const data = budget(
      [checking, savings, closed, tracking, visa],
      [
        ...paid("p1", "checking", "2026-10-01", 5000),
        ...paid("p2", "old", "2026-10-20", 5000),
        ...voided,
      ],
    );
    expect(cardPaymentDefaults(data, "visa").fromAccountId).toBe("checking");
  });

  it("falls back to the first open checking account, else nothing", () => {
    expect(cardPaymentDefaults(budget([visa, checking, savings], []), "visa")).toEqual({
      fromAccountId: "checking",
      payee: "Payment to visa",
    });
    // A payment with no payee still names the card.
    const blank = budget([checking, visa], paid("p1", "checking", "2026-10-01", 5000));
    expect(cardPaymentDefaults(blank, "visa").payee).toBe("Payment to visa");
    // Card credits (an inflow that is not a transfer) are not payments.
    const credit = tx({ id: "c", amount: 1000 });
    expect(cardPaymentDefaults(budget([visa], [credit]), "visa").fromAccountId).toBeNull();
  });
});

describe("cardPaymentAmount", () => {
  const card = (owed: number, open = true): CardPaymentInfo => ({
    accountId: "visa",
    open,
    owed,
    uncovered: 0,
    extraPaid: { month: 0, yearToDate: 0 },
  });

  it("is all of Available to pay (Saved + Remaining) in the current month", () => {
    expect(
      cardPaymentAmount({ card: card(90_000), envelopeMoney: 51_567 }, "2026-12", "2026-12"),
    ).toBe(51_567);
    // Even when the envelope holds more than the card owes.
    expect(
      cardPaymentAmount({ card: card(1_000), envelopeMoney: 5_000 }, "2026-12", "2026-12"),
    ).toBe(5_000);
  });

  it("is 0 in another month, with nothing owed or held, on a closed card or another envelope", () => {
    const row = { card: card(90_000), envelopeMoney: 5_000 };
    expect(cardPaymentAmount(row, "2026-11", "2026-12")).toBe(0);
    expect(cardPaymentAmount({ ...row, card: card(0) }, "2026-12", "2026-12")).toBe(0);
    expect(cardPaymentAmount({ ...row, envelopeMoney: 0 }, "2026-12", "2026-12")).toBe(0);
    expect(cardPaymentAmount({ ...row, card: card(90_000, false) }, "2026-12", "2026-12")).toBe(0);
    expect(cardPaymentAmount({ card: null, envelopeMoney: 5_000 }, "2026-12", "2026-12")).toBe(0);
  });
});
