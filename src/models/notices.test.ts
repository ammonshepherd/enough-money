import { describe, expect, it } from "vitest";
import type { TransactionInput } from "./dataStore";
import {
  assignedNotice,
  countOf,
  deletedNotice,
  noticeText,
  transactionNotice,
  transferNotice,
} from "./notices";

describe("countOf", () => {
  it("uses the singular for one and the plural otherwise", () => {
    expect(countOf(1, "row")).toBe("1 row");
    expect(countOf(0, "row")).toBe("0 rows");
    expect(countOf(3, "row")).toBe("3 rows");
    expect(countOf(2, "payee", "payees")).toBe("2 payees");
  });
});

describe("noticeText", () => {
  it("keeps a short notice as one trimmed line", () => {
    expect(noticeText("  Transaction\n saved ")).toBe("Transaction saved");
  });

  it("cuts a long notice to 80 characters with an ellipsis", () => {
    const text = noticeText(`Renamed to ${"x".repeat(100)}`);
    expect(text).toHaveLength(80);
    expect(text.endsWith("…")).toBe(true);
  });
});

describe("assignedNotice", () => {
  it("names the envelope for money assigned and Available to Assign for money taken back", () => {
    expect(assignedNotice("Groceries", 5000)).toBe("$50.00 assigned to Groceries");
    expect(assignedNotice("Groceries", -2000)).toBe("$20.00 back to Available to Assign");
  });
});

const names = {
  accounts: [
    { id: "chk", name: "Checking", type: "checking" as const, onBudget: true },
    { id: "sav", name: "Savings", type: "checking" as const, onBudget: true },
    { id: "visa", name: "Rewards Visa", type: "credit_card" as const, onBudget: true },
    { id: "loan", name: "Car loan", type: "checking" as const, onBudget: false },
  ],
  envelopes: [
    { id: "food", name: "Groceries" },
    { id: "gas", name: "Gas" },
  ],
};
const tx = (over: Partial<TransactionInput>): TransactionInput => ({
  accountId: "chk",
  date: "2026-12-01",
  amount: -4520,
  payee: "Corner shop",
  memo: "",
  isIncome: false,
  allocations: [],
  ...over,
});

describe("transactionNotice", () => {
  it("says the amount and the envelope it came from", () => {
    const spent = tx({ allocations: [{ envelopeId: "food", amount: -4520 }] });
    expect(transactionNotice(spent, names, false)).toBe("−$45.20 from Groceries");
    expect(transactionNotice(spent, names, true)).toBe("Updated: −$45.20 from Groceries");
  });

  it("names refunds, splits, income, card debt, card credits and rows to review", () => {
    const refund = tx({ amount: 2500, allocations: [{ envelopeId: "gas", amount: 2500 }] });
    expect(transactionNotice(refund, names, false)).toBe("+$25.00 refund to Gas");
    const split = tx({
      amount: -8000,
      allocations: [
        { envelopeId: "food", amount: -5000 },
        { envelopeId: "gas", amount: -3000 },
      ],
    });
    expect(transactionNotice(split, names, false)).toBe("−$80.00 split across 2 envelopes");
    expect(transactionNotice(tx({ amount: 200000, isIncome: true }), names, false)).toBe(
      "+$2,000.00 income",
    );
    const debt = tx({ accountId: "visa", amount: -30000, onCardDebt: true });
    expect(transactionNotice(debt, names, false)).toBe("−$300.00 put on Rewards Visa debt");
    const credit = tx({ accountId: "visa", amount: 2000 });
    expect(transactionNotice(credit, names, false)).toBe("+$20.00 credit on Rewards Visa");
    expect(transactionNotice(tx({ amount: -1234 }), names, false)).toBe(
      "−$12.34 from Checking, to review",
    );
    expect(transactionNotice(tx({ accountId: "loan", amount: -31000 }), names, false)).toBe(
      "−$310.00 in Car loan",
    );
  });
});

describe("transferNotice", () => {
  const side = (accountId: string, amount: number) => ({
    accountId,
    amount,
    date: "2026-12-01",
    payee: "",
    memo: "",
  });

  it("names both accounts, and says paid for a card", () => {
    const move = { transferId: null, sides: [side("sav", 20000), side("chk", -20000)] } as const;
    expect(transferNotice({ ...move, sides: [...move.sides] }, names, false)).toBe(
      "$200.00 moved from Checking to Savings",
    );
    const pay = { transferId: "t1", sides: [side("chk", -51567), side("visa", 51567)] } as const;
    expect(transferNotice({ ...pay, sides: [...pay.sides] }, names, true)).toBe(
      "Updated: $515.67 paid to Rewards Visa from Checking",
    );
  });
});

describe("deletedNotice", () => {
  it("says the amount and payee, or that it was a transfer", () => {
    expect(deletedNotice({ amount: -4520, payee: "Corner shop", transferId: null })).toBe(
      "Deleted −$45.20, Corner shop",
    );
    expect(deletedNotice({ amount: 20000, payee: "", transferId: "t1" })).toBe(
      "Deleted transfer of $200.00",
    );
  });
});
