import { describe, expect, it } from "vitest";
import {
  changesStatement,
  coveringStatement,
  finishProblem,
  reconciledBalanceOn,
  rowsToReconcile,
  statementLine,
  statementNote,
  statementStartProblem,
  statementStatus,
  statementWarning,
  STATEMENT_MESSAGES,
} from "./statements";
import type { Account, AccountStatement, BudgetData, Transaction } from "./types";

const account = (over: Partial<Account> = {}): Account => ({
  id: "chk",
  name: "Checking",
  type: "checking",
  openingBalance: 10_000,
  openingDate: "2026-10-01",
  onBudget: true,
  closedAt: null,
  importFormat: null,
  ...over,
});

const tx = (id: string, date: string, amount: number, over: Partial<Transaction> = {}) =>
  ({
    id,
    accountId: "chk",
    date,
    amount,
    payee: id,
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
    ...over,
  }) satisfies Transaction;

const data = (over: Partial<BudgetData> = {}): BudgetData => ({
  household: { id: "h", name: "Home" },
  accounts: [
    account(),
    account({ id: "visa", name: "Visa", type: "credit_card", openingBalance: 0 }),
  ],
  groups: [],
  envelopes: [],
  envelopeMonths: [],
  monthPlans: [],
  transactions: [
    tx("rent", "2026-10-03", -5_000, { reconciled: true }),
    tx("pay", "2026-10-15", 20_000),
    tx("late", "2026-11-02", -1_000),
    tx("void", "2026-10-04", -9_999, { reconciled: true, voided: true }),
  ],
  incomeRules: [],
  tags: [],
  goals: [],
  payees: [],
  statements: [],
  ...over,
});

const statement = (endDate: string, balance: number, accountId = "chk"): AccountStatement => ({
  id: `s-${endDate}`,
  accountId,
  endDate,
  balance,
});

describe("reconciledBalanceOn", () => {
  it("adds reconciled, not voided transactions dated on or before the day to the opening balance", () => {
    const d = data();
    expect(reconciledBalanceOn(d.accounts[0]!, d.transactions, "2026-10-31")).toBe(5_000);
    expect(reconciledBalanceOn(d.accounts[0]!, d.transactions, "2026-10-02")).toBe(10_000);
  });

  it("counts the ticked ones too", () => {
    const d = data();
    expect(
      reconciledBalanceOn(d.accounts[0]!, d.transactions, "2026-10-31", new Set(["pay", "late"])),
    ).toBe(25_000);
  });
});

describe("finishing a statement", () => {
  it("offers the rows not reconciled yet up to the end date, newest first", () => {
    expect(rowsToReconcile(data(), "chk", "2026-11-30").map((t) => t.id)).toEqual(["late", "pay"]);
    expect(rowsToReconcile(data(), "chk", "2026-10-31").map((t) => t.id)).toEqual(["pay"]);
  });

  it("starts only after the opening date and the latest statement, on an open account", () => {
    expect(statementStartProblem(data(), "chk", "2026-09-30")).toBe(
      STATEMENT_MESSAGES.beforeOpening,
    );
    expect(statementStartProblem(data(), "chk", "")).toBe(STATEMENT_MESSAGES.badDate);
    const later = data({ statements: [statement("2026-10-31", 25_000)] });
    expect(statementStartProblem(later, "chk", "2026-10-31")).toBe(
      STATEMENT_MESSAGES.notAfterLatest,
    );
    expect(statementStartProblem(later, "chk", "2026-11-30")).toBeNull();
    const closed = data({ accounts: [account({ closedAt: "2026-11-01T00:00:00Z" })] });
    expect(statementStartProblem(closed, "chk", "2026-10-31")).toBe(STATEMENT_MESSAGES.closed);
  });

  it("finishes only when the ticked rows bring the difference to $0.00", () => {
    expect(finishProblem(data(), "chk", "2026-10-31", 25_000, [])).toBe(
      STATEMENT_MESSAGES.mismatch,
    );
    expect(finishProblem(data(), "chk", "2026-10-31", 25_000, ["pay"])).toBeNull();
    expect(finishProblem(data(), "chk", "2026-10-31", 24_000, ["pay", "late"])).toBe(
      STATEMENT_MESSAGES.rowNotInStatement,
    );
    expect(finishProblem(data(), "chk", "2026-10-31", 0, ["nope"])).toBe(
      STATEMENT_MESSAGES.rowNotInStatement,
    );
  });
});

describe("statementStatus", () => {
  it("matches while the reconciled balance on its date equals it", () => {
    const d = data({ statements: [statement("2026-10-31", 5_000)] });
    expect(statementStatus(d, "chk")).toMatchObject({ matches: true, difference: 0 });
    expect(statementStatus(d, "visa")).toBeNull();
  });

  it("is kept, but no longer matches, once an edit breaks it", () => {
    const d = data({
      statements: [statement("2026-10-31", 5_000)],
      transactions: [tx("rent", "2026-10-03", -5_200, { reconciled: true })],
    });
    expect(statementStatus(d, "chk")).toMatchObject({ matches: false, difference: -200 });
    expect(statementLine(statementStatus(d, "chk")!, false)).toBe(
      "No longer matches the statement of Oct 31, 2026 ($50.00): off by $2.00",
    );
  });

  it("names a card's statement by what it owed", () => {
    const d = data({
      statements: [statement("2026-10-15", -4_200, "visa")],
      transactions: [tx("gas", "2026-10-10", -4_200, { accountId: "visa", reconciled: true })],
    });
    expect(statementLine(statementStatus(d, "visa")!, true)).toBe(
      "Matched the bank at $42.00 owed on Oct 15, 2026",
    );
  });
});

describe("warnings before changing a covered transaction", () => {
  const d = data({ statements: [statement("2026-10-31", 5_000)] });
  const rent = d.transactions[0]!;

  it("covers reconciled rows dated on or before a statement, by the earliest one", () => {
    const two = data({
      statements: [statement("2026-11-30", 5_000), statement("2026-10-31", 5_000)],
    });
    expect(coveringStatement(two, rent)?.endDate).toBe("2026-10-31");
    expect(coveringStatement(d, d.transactions[1]!)).toBeNull(); // not reconciled
    expect(coveringStatement(d, { ...rent, date: "2026-11-01" })).toBeNull(); // after it
  });

  it("asks only when the date, amount, account or reconciled mark changes", () => {
    expect(changesStatement(rent, { ...rent })).toBe(false);
    expect(changesStatement(rent, { ...rent, amount: -5_001 })).toBe(true);
    expect(changesStatement(rent, { ...rent, date: "2026-10-04" })).toBe(true);
    expect(changesStatement(rent, { ...rent, accountId: "sav" })).toBe(true);
    expect(changesStatement(rent, { ...rent, reconciled: false })).toBe(true);
    expect(changesStatement(rent, null)).toBe(true);
  });

  it("words the question for one row or several", () => {
    expect(statementWarning(d, [rent])).toBe(
      "This was reconciled with the statement of Oct 31, 2026. Change it anyway?",
    );
    expect(statementWarning(d, [rent, d.transactions[1]!], "Unreconcile")).toBe(
      "One of these was reconciled with the statement of Oct 31, 2026. Unreconcile them anyway?",
    );
    expect(statementWarning(d, [d.transactions[1]!])).toBeNull();
    expect(statementNote(d, [rent])).toBe(
      "This was reconciled with the statement of Oct 31, 2026, which will no longer match.",
    );
  });
});
