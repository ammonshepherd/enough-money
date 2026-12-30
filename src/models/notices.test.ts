import { describe, expect, it } from "vitest";
import type { TransactionInput } from "./dataStore";
import {
  assignedNotice,
  batchEnvelopesLeft,
  countOf,
  deletedNotice,
  envelopesLeft,
  noticeText,
  spokenNotice,
  transactionNotice,
  transferEnvelopes,
  transferNotice,
} from "./notices";
import type { TransferInput } from "./transfers";
import type { BudgetData, Transaction } from "./types";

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

/** December 2026: Groceries has $200.00 assigned, Gas $60.00, the Visa's payment envelope $300.00. */
const household = (transactions: BudgetData["transactions"] = []): BudgetData => {
  const account = {
    openingDate: "2026-12-01",
    onBudget: true,
    closedAt: null,
    importFormat: null,
  };
  const inGroup = { groupId: "g", cardAccountId: null, due: null };
  const month = { month: "2026-12", released: 0, planned: 0 };
  return {
    household: { id: "h", name: "Home", setupStep: "done" },
    accounts: [
      { ...account, id: "chk", name: "Checking", type: "checking", openingBalance: 100_000 },
      {
        ...account,
        id: "visa",
        name: "Rewards Visa",
        type: "credit_card",
        openingBalance: -50_000,
      },
    ],
    groups: [
      { id: "cards", name: "Credit card payments", position: 0 },
      { id: "g", name: "Frequent", position: 1 },
    ],
    envelopes: [
      {
        ...inGroup,
        id: "pay",
        groupId: "cards",
        name: "Rewards Visa payment",
        position: 0,
        cardAccountId: "visa",
      },
      { ...inGroup, id: "food", name: "Groceries", position: 0 },
      { ...inGroup, id: "gas", name: "Gas", position: 1 },
      { ...inGroup, id: "fun", name: "Fun", position: 2 },
      { ...inGroup, id: "pets", name: "Pets", position: 3 },
    ],
    envelopeMonths: [
      { ...month, envelopeId: "food", assigned: 20_000 },
      { ...month, envelopeId: "gas", assigned: 6_000 },
      { ...month, envelopeId: "pay", assigned: 30_000 },
    ],
    monthPlans: [],
    transactions,
    incomeRules: [],
    tags: [],
    goals: [],
    payees: [],
    statements: [],
  };
};
const spent = (date: string, envelopeId: string, amount: number): Transaction => ({
  id: `${date}-${envelopeId}`,
  accountId: "chk",
  date,
  amount,
  payee: "Shop",
  memo: "",
  voided: false,
  isTransfer: false,
  isIncome: false,
  onCardDebt: false,
  reconciled: false,
  transferId: null,
  importKey: null,
  tagIds: [],
  allocations: [{ envelopeId, amount }],
});

describe("envelopesLeft", () => {
  const data = household([spent("2026-12-05", "food", -4_520)]);

  it("gives what each envelope has left, once each, and nothing for none", () => {
    expect(envelopesLeft(data, "2026-12", ["food", "gas", "food"], "2026-12")).toEqual({
      rows: [
        { id: "food", name: "Groceries", left: 15_480, card: false },
        { id: "gas", name: "Gas", left: 6_000, card: false },
      ],
      more: 0,
      month: null,
    });
    expect(envelopesLeft(data, "2026-12", [], "2026-12")).toBeNull();
    expect(envelopesLeft(data, "2026-12", ["gone"], "2026-12")).toBeNull();
  });

  it("gives what a card's payment envelope has available to pay", () => {
    expect(envelopesLeft(data, "2026-12", ["pay"], "2026-12")?.rows).toEqual([
      { id: "pay", name: "Rewards Visa payment", left: 30_000, card: true },
    ]);
  });

  it("names the month when it is not the current one", () => {
    expect(envelopesLeft(data, "2026-12", ["food"], "2027-01")?.month).toBe("December 2026");
  });

  it("names three envelopes and counts the rest", () => {
    const left = envelopesLeft(data, "2026-12", ["food", "gas", "fun", "pets"], "2026-12");
    expect(left?.rows.map((r) => r.name)).toEqual(["Groceries", "Gas", "Fun"]);
    expect(left?.more).toBe(1);
  });
});

describe("spokenNotice", () => {
  it("adds the month, each envelope and how many more", () => {
    expect(spokenNotice("Added Gas", null)).toBe("Added Gas");
    const rows = [
      { id: "food", name: "Groceries", left: 15_480, card: false },
      { id: "pay", name: "Rewards Visa payment", left: 30_000, card: true },
    ];
    expect(spokenNotice("Saved", { rows, more: 2, month: "November 2026" })).toBe(
      "Saved. November 2026. Groceries $154.80 remaining. Rewards Visa payment $300.00 available to pay. and 2 more envelopes",
    );
  });
});

describe("transferEnvelopes", () => {
  it("finds the payment envelope of a card in the transfer, and none without a card", () => {
    const side = (accountId: string, amount: number) => ({
      ...{ accountId, amount, date: "2026-12-05", payee: "", memo: "" },
    });
    const { envelopes } = household();
    const pay = { transferId: null, sides: [side("chk", -5_000), side("visa", 5_000)] };
    expect(transferEnvelopes(pay as TransferInput, envelopes)).toEqual(["pay"]);
    const move = { transferId: null, sides: [side("chk", -5_000), side("sav", 5_000)] };
    expect(transferEnvelopes(move as TransferInput, envelopes)).toEqual([]);
  });
});

describe("batchEnvelopesLeft", () => {
  it("starts with the envelope chosen, and says nothing when the rows span months", () => {
    const rows = [spent("2026-12-05", "food", -1_000), spent("2026-12-06", "food", -500)];
    const left = batchEnvelopesLeft(household(), rows, "gas");
    expect(left?.rows.map((r) => [r.name, r.left])).toEqual([
      ["Gas", 6_000],
      ["Groceries", 20_000],
    ]);
    const spanning = [...rows, spent("2026-11-06", "food", -500)];
    expect(batchEnvelopesLeft(household(), spanning)).toBeNull();
  });
});
