import { describe, expect, it } from "vitest";
import { MERGE_MESSAGES, mergeChanges, planMerge, voidedCopy } from "./transactionMerge";
import type { Transaction } from "./types";

const accounts = [
  { id: "Checking", closedAt: null },
  { id: "Savings", closedAt: null },
  { id: "Old", closedAt: "2026-10-02T00:00:00Z" },
];
const tx = (id: string, extra: Partial<Transaction> = {}): Transaction => ({
  id,
  accountId: "Checking",
  date: "2026-10-05",
  amount: -1_000,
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
  ...extra,
});
const reasonOf = (txs: Transaction[]) => {
  const plan = planMerge(accounts, txs);
  return plan.ok ? null : plan.reason;
};
const mergeOf = (txs: Transaction[]) => {
  const plan = planMerge(accounts, txs);
  if (!plan.ok) throw new Error(plan.reason);
  return plan;
};

describe("planMerge refuses", () => {
  it("fewer than two transactions (the same one twice counts once)", () => {
    expect(reasonOf([tx("a")])).toBe(MERGE_MESSAGES.tooFew);
    expect(reasonOf([tx("a"), tx("a")])).toBe(MERGE_MESSAGES.tooFew);
  });

  it("voided rows, other accounts and closed accounts", () => {
    expect(reasonOf([tx("a"), tx("b", { voided: true })])).toBe(MERGE_MESSAGES.notFound);
    expect(reasonOf([tx("a"), tx("b", { accountId: "Savings" })])).toBe(MERGE_MESSAGES.oneAccount);
    expect(reasonOf([tx("a", { accountId: "Old" }), tx("b", { accountId: "Old" })])).toBe(
      MERGE_MESSAGES.closed,
    );
  });

  it("amounts that differ, even by a cent", () => {
    expect(reasonOf([tx("a"), tx("b", { amount: -1_001 })])).toBe(MERGE_MESSAGES.sameAmount);
  });

  it("two transfers", () => {
    const transfer = { isTransfer: true, transferId: "x" };
    expect(reasonOf([tx("a", transfer), tx("b", transfer)])).toBe(MERGE_MESSAGES.oneTransfer);
  });

  it("rows given different things", () => {
    const food = { allocations: [{ envelopeId: "food", amount: -1_000 }] };
    const fun = { allocations: [{ envelopeId: "fun", amount: -1_000 }] };
    expect(reasonOf([tx("a", food), tx("b", fun)])).toBe(MERGE_MESSAGES.disagree);
    expect(reasonOf([tx("a", food), tx("b", { isTransfer: true })])).toBe(MERGE_MESSAGES.disagree);
    const split = {
      allocations: [
        { envelopeId: "food", amount: -400 },
        { envelopeId: "fun", amount: -600 },
      ],
    };
    expect(reasonOf([tx("a", food), tx("b", split)])).toBe(MERGE_MESSAGES.disagree);
    const income = { amount: 5_000, isIncome: true };
    const refund = { amount: 5_000, allocations: [{ envelopeId: "food", amount: 5_000 }] };
    expect(reasonOf([tx("a", income), tx("b", refund)])).toBe(MERGE_MESSAGES.disagree);
  });

  it("more than 20 tags together", () => {
    const tags = (from: number) => Array.from({ length: 11 }, (_, i) => `tag${from + i}`);
    expect(reasonOf([tx("a", { tagIds: tags(0) }), tx("b", { tagIds: tags(11) })])).toBe(
      MERGE_MESSAGES.tooManyTags,
    );
    expect(reasonOf([tx("a", { tagIds: tags(0) }), tx("b", { tagIds: tags(9) })])).toBeNull();
  });
});

describe("planMerge keeps", () => {
  it("an imported row over a typed one, taking the typed row's details", () => {
    const typed = tx("typed", {
      date: "2026-10-03",
      payee: "Corner Grocer",
      memo: "milk",
      allocations: [{ envelopeId: "food", amount: -1_000 }],
      tagIds: ["weekly"],
    });
    const imported = tx("imported", {
      payee: "POS 1234 CORNER GRCR",
      importKey: "k1",
      reconciled: true,
      tagIds: ["bank"],
    });
    const plan = mergeOf([typed, imported]);
    expect(plan.keep.id).toBe("imported");
    expect(plan.voided.map((t) => t.id)).toEqual(["typed"]);
    expect(plan.merged).toEqual({
      ...imported,
      payee: "Corner Grocer",
      memo: "milk",
      allocations: [{ envelopeId: "food", amount: -1_000 }],
      reconciled: true,
      tagIds: ["weekly", "bank"],
    });
  });

  it("the bank's payee and memo when the typed row has none", () => {
    const plan = mergeOf([
      tx("typed"),
      tx("imported", { importKey: "k1", payee: "BANK", memo: "ref 9" }),
    ]);
    expect(plan.merged.payee).toBe("BANK");
    expect(plan.merged.memo).toBe("ref 9");
  });

  it("a transfer over everything, with its own payee and nothing else given", () => {
    const transfer = tx("transfer", {
      isTransfer: true,
      transferId: "x",
      payee: "Transfer",
      date: "2026-10-01",
    });
    const plan = mergeOf([
      tx("imported", { importKey: "k1", payee: "ONLINE XFER", tagIds: ["t"] }),
      transfer,
    ]);
    expect(plan.keep.id).toBe("transfer");
    expect(plan.merged).toEqual({ ...transfer, tagIds: ["t"] });
  });

  it("the latest imported row when two are, then the smallest id", () => {
    const pending = tx("b", { importKey: "pending", date: "2026-10-03" });
    const posted = tx("c", { importKey: "posted", date: "2026-10-05" });
    expect(mergeOf([pending, posted]).keep.id).toBe("c");
    expect(mergeOf([tx("b", { importKey: "1" }), tx("a", { importKey: "2" })]).keep.id).toBe("a");
  });

  it("the latest typed row when none came from the bank, with its own details", () => {
    const plan = mergeOf([
      tx("old", { date: "2026-10-01", payee: "Old name", isIncome: true, amount: 5_000 }),
      tx("new", { payee: "New name", amount: 5_000 }),
    ]);
    expect(plan.keep.id).toBe("new");
    expect(plan.merged.payee).toBe("New name");
    expect(plan.merged.isIncome).toBe(true);
  });

  it("card debt and a split when the others have nothing", () => {
    const debt = mergeOf([tx("a", { onCardDebt: true }), tx("b", { importKey: "k" })]);
    expect(debt.merged.onCardDebt).toBe(true);
    const split = [
      { envelopeId: "food", amount: -400 },
      { envelopeId: "fun", amount: -600 },
    ];
    // The same split, lines in another order, agrees.
    const plan = mergeOf([
      tx("a", { allocations: split }),
      tx("b", { allocations: [...split].reverse(), importKey: "k" }),
      tx("c"),
    ]);
    expect(plan.merged.allocations).toEqual([...split].reverse());
    expect(plan.voided).toHaveLength(2);
  });
});

describe("mergeChanges", () => {
  it("keeps one and voids the rest, which then count toward nothing", () => {
    const food = { allocations: [{ envelopeId: "food", amount: -1_000 }], tagIds: ["t"] };
    const plan = mergeOf([tx("a", food), tx("b", { importKey: "k" })]);
    const changes = mergeChanges(plan);
    expect(changes[0]).toEqual({ before: plan.keep, after: plan.merged });
    expect(changes[1]!.after).toEqual(voidedCopy(plan.voided[0]!));
    expect(changes[1]!.after).toMatchObject({
      voided: true,
      allocations: [],
      tagIds: [],
      importKey: null,
    });
  });
});
