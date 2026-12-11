import { describe, expect, it } from "vitest";
import { batchChange, batchExclusion, importedCount, moveTargets } from "./batchEdits";
import type { Account, Transaction } from "./types";

const account = (id: string, extra: Partial<Account> = {}): Account => ({
  id,
  name: id,
  type: "checking",
  openingBalance: 0,
  openingDate: "2026-10-01",
  onBudget: true,
  closedAt: null,
  importFormat: null,
  ...extra,
});
const accounts = [
  account("Checking"),
  account("Savings", { openingDate: "2026-10-10" }),
  account("Old", { closedAt: "2026-10-02T00:00:00Z" }),
  account("Visa", { type: "credit_card" }),
  account("Brokerage", { onBudget: false }),
];
const tx = (extra: Partial<Transaction> = {}): Transaction => ({
  id: "t",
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
const data = { accounts };

describe("batchExclusion", () => {
  const split = tx({
    allocations: [
      { envelopeId: "a", amount: -400 },
      { envelopeId: "b", amount: -600 },
    ],
  });

  it("leaves out transfers and splits for delete, move and change date, saying why", () => {
    for (const action of [
      { kind: "delete" } as const,
      { kind: "redate", date: "2026-10-06" } as const,
      { kind: "move", accountId: "Savings" } as const,
    ]) {
      expect(batchExclusion(data, tx({ isTransfer: true }), action)).toMatch(
        /^Can’t include this transfer because it has a matching side in another account\./,
      );
      expect(batchExclusion(data, split, action)).toMatch(
        /^Can’t include this split because its amount is shared across several envelopes\./,
      );
    }
    expect(batchExclusion(data, tx({ importKey: "k" }), { kind: "delete" })).toBeNull();
  });

  it("moves only typed-in rows dated after the target opened", () => {
    const move = { kind: "move", accountId: "Savings" } as const;
    expect(batchExclusion(data, tx({ importKey: "k" }), move)).toMatch(
      /came from the bank’s file\. Moved to another account, it would come back here/,
    );
    expect(batchExclusion(data, tx(), move)).toBe(
      "Can’t include this transaction because Savings opened on Oct 10, 2026, and a transaction can’t be dated before its account opened.",
    );
    expect(batchExclusion(data, tx({ date: "2026-10-10" }), move)).toBeNull();
  });

  it("never dates a row before its account opened", () => {
    expect(batchExclusion(data, tx(), { kind: "redate", date: "2026-09-30" })).toMatch(
      /because Checking opened on Oct 1, 2026/,
    );
    expect(batchExclusion(data, tx(), { kind: "redate", date: "2026-10-01" })).toBeNull();
  });

  it("puts outflows and refunds in an envelope, never transfers, splits, card credits, Income or card debt", () => {
    const envelope = { kind: "envelope", envelopeId: "e" } as const;
    expect(batchExclusion(data, tx(), envelope)).toBeNull();
    expect(batchExclusion(data, tx({ amount: 500 }), envelope)).toBeNull();
    expect(batchExclusion(data, tx({ importKey: "k" }), envelope)).toBeNull();
    expect(batchExclusion(data, tx({ accountId: "Visa" }), envelope)).toBeNull();
    expect(batchExclusion(data, tx({ isTransfer: true }), envelope)).toMatch(
      /transfer because it moves money between your own accounts/,
    );
    expect(batchExclusion(data, split, envelope)).toMatch(/choose an envelope for each part/);
    expect(batchExclusion(data, tx({ accountId: "Visa", amount: 500 }), envelope)).toMatch(
      /^Can’t include this card credit because/,
    );
    expect(batchExclusion(data, tx({ amount: 500, isIncome: true }), envelope)).toMatch(
      /^Can’t include this income because .* Available to Assign/,
    );
    expect(batchExclusion(data, tx({ accountId: "Visa", onCardDebt: true }), envelope)).toMatch(
      /carried as card debt\. Open it and turn off Put on card debt/,
    );
  });

  it("gives any row a payee: transfers and splits too", () => {
    const payee = { kind: "payee", payee: "Shop" } as const;
    expect(batchExclusion(data, tx({ isTransfer: true }), payee)).toBeNull();
    expect(batchExclusion(data, split, payee)).toBeNull();
  });
});

describe("moveTargets", () => {
  it("offers other open accounts of the same kind", () => {
    expect(moveTargets(data, accounts[0]!).map((a) => a.id)).toEqual(["Savings"]);
    expect(moveTargets(data, accounts[3]!)).toEqual([]);
    expect(moveTargets(data, accounts[4]!)).toEqual([]);
  });
});

describe("batchChange and importedCount", () => {
  it("describes each change", () => {
    const t = tx({ importKey: "k" });
    expect(batchChange(t, { kind: "delete" })).toEqual({ before: t, after: null });
    expect(batchChange(t, { kind: "move", accountId: "Savings" }).after?.accountId).toBe("Savings");
    expect(batchChange(t, { kind: "redate", date: "2026-10-09" }).after?.date).toBe("2026-10-09");
    expect(batchChange(t, { kind: "envelope", envelopeId: "e" }).after?.allocations).toEqual([
      { envelopeId: "e", amount: -1_000 },
    ]);
    expect(batchChange(t, { kind: "payee", payee: "  Shop " }).after?.payee).toBe("Shop");
    expect(importedCount([t, tx()])).toBe(1);
  });
});
