/**
 * Rules every DataStore must enforce, written once and run against both:
 * the in-memory store (memoryStore.rules.test.ts, unit tests) and the real
 * database (integration/storeRules.test.ts, the test project). The UI tests
 * trust the memory store to behave like the database; these tests check it.
 *
 * Each test adds its own accounts, group and envelopes with unique names, so
 * it can run inside a household that already holds data.
 */
import { expect, it } from "vitest";
import { UserFacingError, type DataStore, type TransactionInput } from "./dataStore";
import type { DueRule } from "./dueDates";
import type { GoalDetails } from "./types";
import { STATEMENT_MESSAGES } from "./statements";
import type { ImportFormat } from "./transactionImport";
import type { TransferSide } from "./transfers";

/** A signed-in store whose user already has a household. */
export type StoreFactory = () => Promise<DataStore>;

let runs = 0;

async function setUp(makeStore: StoreFactory) {
  const store = await makeStore();
  const tag = `rules-${Date.now()}-${++runs}`;
  const householdId = (await store.load())!.household.id;
  const opening = { openingBalance: 100_000, openingDate: "2026-10-01" };
  await store.addAccount(householdId, { name: `${tag} Checking`, type: "checking", ...opening });
  await store.addAccount(householdId, { name: `${tag} Savings`, type: "checking", ...opening });
  await store.addAccount(householdId, { name: `${tag} Visa`, type: "credit_card", ...opening });
  await store.addAccount(householdId, {
    name: `${tag} Brokerage`,
    type: "checking",
    onBudget: false,
    ...opening,
  });
  await store.addGroup(householdId, tag, 900);
  let data = (await store.load())!;
  const group = data.groups.find((g) => g.name === tag)!;
  await store.addEnvelope(householdId, group.id, `${tag} A`, 0);
  await store.addEnvelope(householdId, group.id, `${tag} B`, 1);
  data = (await store.load())!;

  const account = (name: string) => data.accounts.find((a) => a.name === `${tag} ${name}`)!.id;
  const envelope = (name: string) => data.envelopes.find((e) => e.name === `${tag} ${name}`)!.id;
  const visa = account("Visa");
  const ids = {
    checking: account("Checking"),
    savings: account("Savings"),
    visa,
    tracking: account("Brokerage"),
    a: envelope("A"),
    b: envelope("B"),
    visaPayment: data.envelopes.find((e) => e.cardAccountId === visa)!.id,
    group: group.id,
  };
  const save = (
    accountId: string,
    amount: number,
    lines: [string, number][],
    isIncome = false,
  ): Promise<void> =>
    store.saveTransaction(householdId, {
      accountId,
      date: "2026-10-05",
      amount,
      payee: tag,
      memo: "",
      isIncome,
      allocations: lines.map(([envelopeId, cents]) => ({ envelopeId, amount: cents })),
    } satisfies TransactionInput);
  const side = (accountId: string, amount: number): TransferSide => ({
    accountId,
    date: "2026-10-06",
    amount,
    payee: tag,
    memo: "",
  });
  return { store, householdId, ids, save, side, prefix: tag };
}

/** A bank file layout: date, description, signed amount. */
const BATCH_FORMAT: ImportFormat = {
  version: 1,
  hasHeader: true,
  headers: ["date", "description", "amount"],
  columnCount: 3,
  date: 0,
  dateOrder: "YMD",
  description: 1,
  memo: -1,
  amount: { kind: "signed", column: 2, flip: false },
  bankId: -1,
};

/** The promise fails with a message the user can be shown, matching `message`. */
async function rejects(promise: Promise<unknown>, message: RegExp) {
  const error: unknown = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error, `expected a rejection matching ${message}`).toBeInstanceOf(UserFacingError);
  expect((error as Error).message).toMatch(message);
}

/** Registers the shared rule tests; call inside a describe block. */
export function storeRuleTests(makeStore: StoreFactory) {
  it("accepts a valid split on checking and on a card purchase", async () => {
    const { store, ids, save } = await setUp(makeStore);
    await save(ids.checking, -5_000, [
      [ids.a, -2_000],
      [ids.b, -3_000],
    ]);
    await save(ids.visa, -1_000, [
      [ids.a, -400],
      [ids.b, -600],
    ]);
    const data = (await store.load())!;
    const mine = data.transactions.filter((t) => [ids.checking, ids.visa].includes(t.accountId));
    expect(mine.map((t) => t.allocations.length)).toEqual([2, 2]);
  });

  it("rejects split lines that break the rules", async () => {
    const { ids, save } = await setUp(makeStore);
    await rejects(
      save(ids.checking, -5_000, [
        [ids.a, -2_000],
        [ids.a, -3_000],
      ]),
      /only once/,
    );
    await rejects(
      save(ids.checking, -5_000, [
        [ids.a, 1_000],
        [ids.b, -6_000],
      ]),
      /same way/,
    );
    await rejects(
      save(ids.checking, -5_000, [
        [ids.a, -1_000],
        [ids.b, -1_000],
      ]),
      /must sum/,
    );
  });

  it("keeps card credits and payment envelopes out of envelopes", async () => {
    const { ids, save } = await setUp(makeStore);
    await rejects(save(ids.visa, 1_000, [[ids.a, 1_000]]), /card credit/);
    await rejects(
      save(ids.checking, -5_000, [
        [ids.a, -1_000],
        [ids.visaPayment, -4_000],
      ]),
      /payment envelope/,
    );
  });

  it("allows Income only on a positive non-card inflow without an envelope", async () => {
    const { ids, save } = await setUp(makeStore);
    await save(ids.checking, 2_000, [], true);
    await rejects(save(ids.checking, -2_000, [], true), /Income is money coming in/);
    await rejects(save(ids.checking, 2_000, [[ids.a, 2_000]], true), /without an envelope/);
    await rejects(save(ids.visa, 2_000, [], true), /card credit.*Income/);
  });

  it("protects a card's payment envelope while the card is open", async () => {
    const { store, ids } = await setUp(makeStore);
    await rejects(store.renameEnvelope(ids.visaPayment, "Something else"), /named after its card/);
    await rejects(store.moveEnvelope(ids.visaPayment, ids.group, 0), /stays in its group/);
    await rejects(store.deleteEnvelope(ids.visaPayment), /cannot be deleted while the card/);
    // Renaming the card renames its envelope.
    await store.updateAccount(ids.visa, {
      name: `Renamed ${ids.visa.slice(0, 8)}`,
      openingBalance: 100_000,
      openingDate: "2026-10-01",
    });
    const data = (await store.load())!;
    const payment = data.envelopes.find((e) => e.id === ids.visaPayment)!;
    expect(payment.name).toContain(`Renamed ${ids.visa.slice(0, 8)}`);
  });

  it("saves transfers only as two sides in different accounts that cancel out", async () => {
    const { store, ids, side } = await setUp(makeStore);
    await store.saveTransfer({
      transferId: null,
      sides: [side(ids.checking, -3_000), side(ids.savings, 3_000)],
    });
    await rejects(
      store.saveTransfer({
        transferId: null,
        sides: [side(ids.checking, -3_000), side(ids.savings, 2_000)],
      }),
      /different accounts that cancel out/,
    );
    // Both sides in one account. The database stops this with a unique index
    // before its friendlier check runs, so only the refusal is compared (the
    // transfer form never offers the same account twice).
    await rejects(
      store.saveTransfer({
        transferId: null,
        sides: [side(ids.checking, -3_000), side(ids.checking, 3_000)],
      }),
      /./,
    );
  });

  it("keeps a tracking account standalone: no envelopes, Income or transfers", async () => {
    const { store, householdId, ids, save, side } = await setUp(makeStore);
    await save(ids.tracking, 2_500, []);
    await save(ids.tracking, -1_000, []);
    await rejects(save(ids.tracking, -1_000, [[ids.a, -1_000]]), /tracking account/);
    await rejects(save(ids.tracking, 2_000, [], true), /tracking account/);
    await rejects(
      store.saveTransfer({
        transferId: null,
        sides: [side(ids.checking, -3_000), side(ids.tracking, 3_000)],
      }),
      /tracking account/,
    );
    const inflow = (await store.load())!.transactions.find(
      (t) => t.accountId === ids.tracking && t.amount === 2_500,
    )!;
    expect(await store.markIncome([inflow.id])).toBe(0);
    // Only a checking-type account can be off budget.
    await rejects(
      store.addAccount(householdId, {
        name: `Card ${ids.tracking.slice(0, 8)}`,
        type: "credit_card",
        onBudget: false,
        openingBalance: 0,
        openingDate: "2026-10-01",
      }),
      /./,
    );
  });

  it("never marks rows imported into a tracking account as Income", async () => {
    const { store, ids } = await setUp(makeStore);
    const format: ImportFormat = {
      version: 1,
      hasHeader: true,
      headers: ["date", "description", "amount"],
      columnCount: 3,
      date: 0,
      dateOrder: "YMD",
      description: 1,
      memo: -1,
      amount: { kind: "signed", column: 2, flip: false },
      bankId: -1,
    };
    const row = (importKey: string) => ({
      date: "2026-10-07",
      amount: 1_200,
      payee: "Dividend",
      memo: "",
      importKey,
      isIncome: true,
      matchId: null,
    });
    await store.importTransactions(ids.tracking, format, [row(`t-${ids.tracking}`)]);
    await store.importTransactions(ids.checking, format, [row(`c-${ids.checking}`)]);
    const data = (await store.load())!;
    const income = (accountId: string) =>
      data.transactions.find((t) => t.accountId === accountId && t.payee === "Dividend")!.isIncome;
    expect(income(ids.tracking)).toBe(false);
    expect(income(ids.checking)).toBe(true);
  });

  it("deletes, moves and redates basic ticked transactions, all or nothing", async () => {
    const { store, ids, save, side, prefix } = await setUp(makeStore);
    await save(ids.checking, -1_000, [[ids.a, -1_000]]);
    await save(ids.checking, -2_000, []);
    await save(ids.checking, -3_000, [
      [ids.a, -1_000],
      [ids.b, -2_000],
    ]);
    await store.saveTransfer({
      transferId: null,
      sides: [side(ids.checking, -4_000), side(ids.savings, 4_000)],
    });
    await store.importTransactions(ids.checking, BATCH_FORMAT, [
      {
        date: "2026-10-08",
        amount: -5_000,
        payee: prefix,
        memo: "",
        importKey: `b-${ids.checking}`,
        isIncome: false,
        matchId: null,
      },
    ]);
    const mine = async () =>
      (await store.load())!.transactions.filter(
        (t) => t.payee === prefix && [ids.checking, ids.savings].includes(t.accountId),
      );
    const by = async (amount: number) => (await mine()).find((t) => t.amount === amount)!.id;
    const [plain, uncategorized, split, transfer, imported] = await Promise.all(
      [-1_000, -2_000, -3_000, -4_000, -5_000].map(by),
    );

    // Transfers and splits are refused, and the whole batch with them.
    await rejects(store.deleteTransactions([plain!, split!]), /one at a time/);
    await rejects(store.redateTransactions([plain!, transfer!], "2026-10-20"), /one at a time/);
    await rejects(store.deleteTransactions([plain!, crypto.randomUUID()]), /Select them again/);
    expect(await by(-1_000)).toBe(plain);

    // New date: never before the account opened.
    await rejects(store.redateTransactions([plain!], "2026-09-30"), /before its account opened/);
    expect(await store.redateTransactions([plain!, imported!], "2026-10-20")).toBe(2);
    expect((await mine()).filter((t) => t.date === "2026-10-20")).toHaveLength(2);

    // Move: typed in only, to an open account of the same kind.
    await rejects(store.moveTransactions([imported!], ids.savings), /typed in/);
    await rejects(store.moveTransactions([plain!], ids.visa), /same kind/);
    await rejects(store.moveTransactions([plain!], ids.tracking), /same kind/);
    expect(await store.moveTransactions([plain!, uncategorized!], ids.savings)).toBe(2);
    const moved = (await mine()).find((t) => t.id === plain)!;
    expect(moved.accountId).toBe(ids.savings);
    expect(moved.allocations).toEqual([{ envelopeId: ids.a, amount: -1_000 }]);

    // Delete: imported rows too.
    expect(await store.deleteTransactions([plain!, imported!])).toBe(2);
    const left = await mine();
    expect(left.map((t) => t.id)).not.toContain(plain);
    expect(left.find((t) => t.id === imported)).toMatchObject({ voided: true });
    // Gone for good: neither can be changed again.
    await rejects(store.deleteTransactions([imported!]), /Select them again/);
  });

  it("keeps a deleted bank row's import key, so importing again does not bring it back", async () => {
    const { store, householdId, ids, save, side, prefix } = await setUp(makeStore);
    const bankRow = (amount: number, n: number) => ({
      date: "2026-10-07",
      amount,
      payee: prefix,
      memo: "",
      importKey: `fp:${prefix}|${n}`,
      isIncome: false,
      matchId: null,
    });
    const rows = [bankRow(-1_500, 0), bankRow(-2_500, 1)];
    expect(await store.importTransactions(ids.checking, BATCH_FORMAT, rows)).toBe(2);
    await save(ids.checking, -3_500, [[ids.a, -3_500]]);
    const all = async () =>
      (await store.load())!.transactions.filter((t) =>
        [ids.checking, ids.visa].includes(t.accountId),
      );
    const by = async (amount: number) => (await all()).find((t) => t.amount === amount);
    const bought = (await by(-1_500))!;
    const paid = (await by(-2_500))!;
    const edited = {
      id: bought.id,
      accountId: ids.checking,
      date: bought.date,
      amount: bought.amount,
      payee: prefix,
      memo: "",
      isIncome: false,
      allocations: [{ envelopeId: ids.a, amount: bought.amount }],
    };
    await store.saveTransaction(householdId, edited);
    // The other bank row is a card payment, its card side typed in.
    await store.saveTransfer({
      transferId: null,
      sides: [{ ...side(ids.checking, -2_500), id: paid.id }, side(ids.visa, 2_500)],
    });

    await store.deleteTransaction(bought.id);
    await store.deleteTransaction(paid.id);
    await store.deleteTransaction((await by(-3_500))!.id);
    // The bank rows are voided with nothing given; what was typed in is gone.
    const gone = await all();
    expect(gone).toHaveLength(2);
    for (const tx of gone) {
      expect(tx).toMatchObject({ voided: true, allocations: [], isTransfer: false });
      expect(tx.importKey).not.toBeNull();
    }

    expect(await store.importTransactions(ids.checking, BATCH_FORMAT, rows)).toBe(0);
    // Deleted meanwhile, it cannot be saved again.
    await rejects(store.saveTransaction(householdId, edited), /not found/);
    expect((await all()).every((t) => t.voided)).toBe(true);
  });

  it("gives ticked transactions one envelope or one payee, all or nothing", async () => {
    const { store, ids, save, side, prefix } = await setUp(makeStore);
    await save(ids.checking, -1_000, [[ids.a, -1_000]]);
    await save(ids.checking, -2_000, []);
    await save(ids.checking, 3_000, []);
    await save(ids.checking, 4_000, [], true);
    await save(ids.visa, 5_000, []);
    await save(ids.tracking, -6_000, []);
    await save(ids.checking, -7_000, [
      [ids.a, -3_000],
      [ids.b, -4_000],
    ]);
    await store.saveTransfer({
      transferId: null,
      sides: [side(ids.checking, -8_000), side(ids.savings, 8_000)],
    });
    const mine = async () =>
      (await store.load())!.transactions.filter((t) => t.payee.startsWith(prefix));
    const by = async (amount: number) => (await mine()).find((t) => t.amount === amount)!.id;
    const [inA, uncategorized, refund, income, cardCredit, tracked, split, transfer] =
      await Promise.all([-1_000, -2_000, 3_000, 4_000, 5_000, -6_000, -7_000, -8_000].map(by));

    // Envelope: refused for Income, card credits, splits, transfers, P and tracking.
    await rejects(store.setTransactionsEnvelope([uncategorized!, income!], ids.b), /one at a time/);
    await rejects(store.setTransactionsEnvelope([cardCredit!], ids.b), /one at a time/);
    await rejects(store.setTransactionsEnvelope([split!], ids.b), /one at a time/);
    await rejects(store.setTransactionsEnvelope([transfer!], ids.b), /one at a time/);
    await rejects(store.setTransactionsEnvelope([uncategorized!], ids.visaPayment), /fills itself/);
    await rejects(store.setTransactionsEnvelope([tracked!], ids.b), /stands alone/);
    expect((await mine()).find((t) => t.id === uncategorized)!.allocations).toEqual([]);

    // Outflows and refunds alike, replacing an envelope they had.
    expect(await store.setTransactionsEnvelope([inA!, uncategorized!, refund!], ids.b)).toBe(3);
    const after = await mine();
    expect(after.find((t) => t.id === inA)!.allocations).toEqual([
      { envelopeId: ids.b, amount: -1_000 },
    ]);
    expect(after.find((t) => t.id === refund)!.allocations).toEqual([
      { envelopeId: ids.b, amount: 3_000 },
    ]);
    expect(await store.setTransactionsEnvelope([inA!], ids.b)).toBe(0);

    // Payee: any row, a transfer's side alone; trimmed and saved as a payee.
    await rejects(store.setTransactionsPayee([inA!], "   "), /1 to 200/);
    await rejects(
      store.setTransactionsPayee([inA!, crypto.randomUUID()], "x"),
      /Select them again/,
    );
    const name = `${prefix} Shop`;
    expect(await store.setTransactionsPayee([inA!, split!, transfer!], `  ${name}  `)).toBe(3);
    const renamed = (await store.load())!;
    const transferRow = renamed.transactions.find((t) => t.id === transfer)!;
    expect(transferRow.payee).toBe(name);
    const otherSide = renamed.transactions.find(
      (t) => t.transferId === transferRow.transferId && t.id !== transfer,
    )!;
    expect(otherSide.payee).toBe(prefix);
    expect(renamed.transactions.find((t) => t.id === split)!.payee).toBe(name);
    expect(renamed.payees.map((p) => p.name)).toContain(name);
  });

  it("merges duplicates: keeps the bank row with the typed details, voids the rest", async () => {
    const { store, householdId, ids, save, side, prefix } = await setUp(makeStore);
    const tagName = `${prefix} t`.slice(0, 30);
    const tagId = await store.addTag(householdId, { name: tagName, color: "blue" });
    // Typed in: an envelope, a memo and a tag.
    await store.saveTransaction(householdId, {
      accountId: ids.checking,
      date: "2026-10-03",
      amount: -6_000,
      payee: `${prefix} typed`,
      memo: "milk",
      isIncome: false,
      allocations: [{ envelopeId: ids.a, amount: -6_000 }],
      tagIds: [tagId],
    });
    await save(ids.checking, -7_000, [[ids.a, -7_000]]);
    await save(ids.checking, -7_000, [[ids.b, -7_000]]);
    await save(ids.checking, -6_001, []);
    await store.saveTransfer({
      transferId: null,
      sides: [side(ids.checking, -8_000), side(ids.savings, 8_000)],
    });
    const bankRow = (amount: number, key: string) => ({
      date: "2026-10-05",
      amount,
      payee: `${prefix} BANK`,
      memo: "",
      importKey: `${key}-${ids.checking}`,
      isIncome: false,
      matchId: null,
    });
    await store.importTransactions(ids.checking, BATCH_FORMAT, [
      bankRow(-6_000, "m1"),
      bankRow(-8_000, "m3"),
    ]);
    const all = async () =>
      (await store.load())!.transactions.filter((t) => t.accountId === ids.checking);
    const find = async (amount: number, imported: boolean) =>
      (await all()).find((t) => t.amount === amount && (t.importKey !== null) === imported)!.id;
    const typed = await find(-6_000, false);
    const imported = await find(-6_000, true);

    // Refused, changing nothing: one row, different amounts, other accounts, two transfers.
    await rejects(store.mergeTransactions([typed]), /two or more/);
    await rejects(store.mergeTransactions([typed, await find(-6_001, false)]), /same amount/);
    const savingsSide = (await store.load())!.transactions.find(
      (t) => t.accountId === ids.savings && t.amount === 8_000,
    )!.id;
    await rejects(store.mergeTransactions([await find(-8_000, false), savingsSide]), /one account/);
    // Rows given different envelopes.
    const sevens = (await all()).filter((t) => t.amount === -7_000).map((t) => t.id);
    expect(sevens).toHaveLength(2);
    await rejects(store.mergeTransactions(sevens), /different envelopes/);

    expect(await store.mergeTransactions([typed, imported])).toBe(imported);
    const after = await all();
    const kept = after.find((t) => t.id === imported)!;
    expect(kept).toMatchObject({
      payee: `${prefix} typed`,
      memo: "milk",
      voided: false,
      allocations: [{ envelopeId: ids.a, amount: -6_000 }],
      tagIds: [tagId],
    });
    expect(kept.importKey).toBe(`m1-${ids.checking}`);
    const gone = after.find((t) => t.id === typed)!;
    expect(gone).toMatchObject({ voided: true, allocations: [], tagIds: [] });
    // A voided row cannot be merged again.
    await rejects(store.mergeTransactions([typed, imported]), /Select them again/);

    // A transfer is kept over a bank row, which then keeps its key, voided.
    const transfer = await find(-8_000, false);
    expect(await store.mergeTransactions([await find(-8_000, true), transfer])).toBe(transfer);
    const bank = (await all()).find((t) => t.importKey === `m3-${ids.checking}`)!;
    expect(bank.voided).toBe(true);
    expect((await all()).find((t) => t.id === transfer)!.isTransfer).toBe(true);
  });

  it("removes an account only during setup and while nothing uses it (v0.70.0)", async () => {
    const { store, householdId, ids, prefix, save } = await setUp(makeStore);
    await store.setSetupStep(householdId, "done");
    await rejects(store.removeSetupAccount(ids.savings), /only be removed during setup/);
    await store.setSetupStep(householdId, "setup");
    try {
      await save(ids.checking, -500, [[ids.a, -500]]);
      await rejects(store.removeSetupAccount(ids.checking), /still in use/);
      // A card goes with its payment envelope.
      await store.removeSetupAccount(ids.visa);
      await store.removeSetupAccount(ids.savings);
      const data = (await store.load())!;
      expect(data.accounts.some((a) => a.name.startsWith(`${prefix} Visa`))).toBe(false);
      expect(data.accounts.some((a) => a.id === ids.savings)).toBe(false);
      expect(data.envelopes.some((e) => e.id === ids.visaPayment)).toBe(false);
    } finally {
      await store.setSetupStep(householdId, "done");
    }
  });

  it("renames the household, never to a blank name", async () => {
    const { store, householdId } = await setUp(makeStore);
    const before = (await store.load())!.household.name;
    await rejects(store.renameHousehold(householdId, "   "), /name/);
    try {
      await store.renameHousehold(householdId, `${before} (renamed)`);
      expect((await store.load())!.household.name).toBe(`${before} (renamed)`);
    } finally {
      // The test database's household keeps its name for the other tests.
      await store.renameHousehold(householdId, before);
    }
  });

  it("refuses to delete what is still in use", async () => {
    const { store, ids, save } = await setUp(makeStore);
    await save(ids.checking, -1_000, [[ids.a, -1_000]]);
    await rejects(store.deleteEnvelope(ids.a), /still in use/);
    await rejects(store.deleteGroup(ids.group), /still in use/);
    // An unused envelope can go.
    await store.deleteEnvelope(ids.b);
  });

  it("releases from Saved, undoes it, and moves Remaining into Saved (below $0.00)", async () => {
    const { store, ids } = await setUp(makeStore);
    const released = async (month: string) =>
      (await store.load())!.envelopeMonths.find((m) => m.envelopeId === ids.a && m.month === month)
        ?.released;
    await store.adjustEnvelopeMonth(ids.a, "2026-12", { released: 8_000 });
    // The cover prompt's undo takes back part, then the rest, of what it released.
    await store.adjustEnvelopeMonth(ids.a, "2026-12", { released: -3_000 });
    expect(await released("2026-12")).toBe(5_000);
    await store.adjustEnvelopeMonth(ids.a, "2026-12", { released: -5_000 });
    expect(await released("2026-12")).toBe(0);
    // Moving Remaining into Saved (v0.73.0) takes it below $0.00, a month with no record too.
    await store.adjustEnvelopeMonth(ids.a, "2026-12", { released: -1_500 });
    expect(await released("2026-12")).toBe(-1_500);
    await store.adjustEnvelopeMonth(ids.a, "2027-01", { released: -200 });
    expect(await released("2027-01")).toBe(-200);
  });

  it("refuses a reorder made from an out-of-date list", async () => {
    const { store, ids } = await setUp(makeStore);
    await rejects(store.reorderEnvelopes(ids.group, [ids.a]), /have changed/);
    await store.reorderEnvelopes(ids.group, [ids.b, ids.a]);
  });

  it("keeps one active goal per envelope, never on a card's payment envelope", async () => {
    const { store, householdId, ids } = await setUp(makeStore);
    const goalOf = async (envelopeId: string) =>
      (await store.load())!.goals.filter((g) => g.envelopeId === envelopeId);
    const byDate = (amount: number, date: string): GoalDetails => ({
      kind: "by_date",
      amount,
      date,
      repeatMonths: null,
    });
    await store.setGoal(householdId, ids.a, byDate(120_000, "2027-03-31"));
    await store.setGoal(householdId, ids.a, byDate(150_000, "2027-06-30"));
    let goals = await goalOf(ids.a);
    expect(goals).toHaveLength(1);
    expect(goals[0]).toMatchObject({ amount: 150_000, date: "2027-06-30", archivedAt: null });

    await store.archiveGoal(goals[0]!.id);
    await rejects(store.archiveGoal(goals[0]!.id), /Goal not found/);
    await store.setGoal(householdId, ids.a, byDate(5_000, "2027-01-31"));
    goals = await goalOf(ids.a);
    expect(goals).toHaveLength(2);
    expect(goals.filter((g) => g.archivedAt === null)).toMatchObject([{ amount: 5_000 }]);

    await rejects(
      store.setGoal(householdId, ids.visaPayment, byDate(5_000, "2027-01-31")),
      /payment envelope cannot have a goal/,
    );
    await rejects(store.setGoal(householdId, ids.b, byDate(0, "2027-01-31")), /amount/);

    await store.setGoal(householdId, ids.b, byDate(1_000, "2027-01-31"));
    await store.deleteGoal((await goalOf(ids.b))[0]!.id);
    expect(await goalOf(ids.b)).toEqual([]);
    // Deleting the envelope takes its goals with it.
    await store.deleteEnvelope(ids.a);
    expect(await goalOf(ids.a)).toEqual([]);
  });

  it("keeps each kind of goal, and changing the kind leaves nothing of the old one", async () => {
    const { store, householdId, ids } = await setUp(makeStore);
    const goals: GoalDetails[] = [
      { kind: "by_date", amount: 60_000, date: "2027-03-03", repeatMonths: 12 },
      { kind: "set_aside", amount: 20_000 },
      { kind: "by_date", amount: 60_000, date: "2027-03-03", repeatMonths: 2 },
      { kind: "refill", amount: 60_000 },
      { kind: "by_date", amount: 60_000, date: "2027-03-03", repeatMonths: null },
    ];
    for (const goal of goals) {
      await store.setGoal(householdId, ids.a, goal);
      const [saved, ...others] = (await store.load())!.goals;
      expect(others).toEqual([]);
      expect(saved).toEqual({ ...goal, id: saved!.id, envelopeId: ids.a, archivedAt: null });
    }
    await rejects(
      store.setGoal(householdId, ids.a, { ...goals[0]!, repeatMonths: 5 } as never),
      /repeat every 2, 3, 4 or 6/,
    );
  });

  it("keeps an envelope's due date and how it repeats, card payment envelopes too", async () => {
    const { store, ids } = await setUp(makeStore);
    const dueOf = async (envelopeId: string) =>
      (await store.load())!.envelopes.find((e) => e.id === envelopeId)!.due;
    expect(await dueOf(ids.a)).toBeNull();

    const rules: DueRule[] = [
      { repeat: "month", day: 15 },
      { repeat: "months", every: 2, day: 31, start: "2027-01" },
      { repeat: "week", every: 2, on: "2026-12-14" },
      { repeat: "twice_month", day: 1, day2: 15 },
      { repeat: "year", on: "2000-02-29" },
      { repeat: "once", on: "2027-03-03" },
    ];
    for (const rule of rules) {
      await store.setDue(ids.a, rule);
      expect(await dueOf(ids.a)).toEqual(rule);
    }
    await store.setDue(ids.visaPayment, { repeat: "month", day: 31 });
    expect(await dueOf(ids.visaPayment)).toEqual({ repeat: "month", day: 31 });
    expect(await dueOf(ids.b)).toBeNull();

    await rejects(store.setDue(ids.a, { repeat: "month", day: 0 }), /from 1 to 31/);
    await rejects(store.setDue(ids.a, { repeat: "month", day: 2.5 }), /from 1 to 31/);
    await rejects(
      store.setDue(ids.a, { repeat: "months", every: 5 as 2, day: 1, start: "2027-01" }),
      /2, 3, 4 or 6/,
    );
    await rejects(
      store.setDue(ids.a, { repeat: "week", every: 3 as 1, on: "2026-12-14" }),
      /2 weeks/,
    );
    await rejects(
      store.setDue(ids.a, { repeat: "twice_month", day: 15, day2: 15 }),
      /after the first/,
    );
    await rejects(store.setDue(ids.a, { repeat: "once", on: "2027-02-30" }), /date it is due/);
    expect(await dueOf(ids.a)).toEqual(rules.at(-1));

    await store.setDue(ids.a, null);
    await store.setDue(ids.visaPayment, null);
    expect(await dueOf(ids.a)).toBeNull();
    expect(await dueOf(ids.visaPayment)).toBeNull();
  });

  it("keeps one Expected income per month, $0.00 or more, cleared with null", async () => {
    const { store, householdId, prefix } = await setUp(makeStore);
    // A month far from the seeded data, put back to no Expected income after.
    const month = "2091-03";
    const plansOf = async () => (await store.load())!.monthPlans.filter((p) => p.month === month);
    try {
      await store.setExpectedIncome(householdId, month, 420_000);
      await store.setExpectedIncome(householdId, month, 300_000);
      expect(await plansOf()).toEqual([{ month, expectedIncome: 300_000 }]);

      await rejects(store.setExpectedIncome(householdId, month, -1), /negative/);
      await rejects(store.setExpectedIncome(householdId, "2091-13", 1_000), /Month/);
      expect(await plansOf()).toEqual([{ month, expectedIncome: 300_000 }]);

      // A plan file's Income row sets it with the plan.
      await store.importEnvelopePlan(
        householdId,
        month,
        [{ group: prefix, envelope: `${prefix} A`, planned: 25_000 }],
        510_000,
      );
      expect(await plansOf()).toEqual([{ month, expectedIncome: 510_000 }]);

      await store.setExpectedIncome(householdId, month, 0);
      expect(await plansOf()).toEqual([{ month, expectedIncome: 0 }]);
      await store.setExpectedIncome(householdId, month, null);
      expect(await plansOf()).toEqual([]);
    } finally {
      await store.setExpectedIncome(householdId, month, null);
    }
  });

  it("keeps tag names unique per household, ignoring case, with a known colour", async () => {
    const { store, householdId, prefix } = await setUp(makeStore);
    const trip = await store.addTag(householdId, { name: `  ${prefix}   T1 `, color: "blue" });
    const work = await store.addTag(householdId, { name: `${prefix} T2`, color: "grey" });
    let data = (await store.load())!;
    expect(data.tags.find((t) => t.id === trip)).toEqual({
      id: trip,
      name: `${prefix} T1`,
      color: "blue",
    });
    await rejects(
      store.addTag(householdId, { name: `${prefix} t1`.toUpperCase(), color: "red" }),
      /already a tag/,
    );
    await rejects(store.updateTag(work, { name: `${prefix} T1`, color: "red" }), /already a tag/);
    await rejects(store.addTag(householdId, { name: "   ", color: "red" }), /name/);
    await rejects(store.addTag(householdId, { name: "x".repeat(31), color: "red" }), /at most/);
    await rejects(
      store.addTag(householdId, { name: `${prefix} T3`, color: "mauve" as "red" }),
      /colour/,
    );
    await store.updateTag(work, { name: `${prefix} T2b`, color: "green" });
    data = (await store.load())!;
    expect(data.tags.find((t) => t.id === work)).toMatchObject({ color: "green" });
  });

  it("saves, keeps and replaces a transaction's tags", async () => {
    const { store, householdId, ids, prefix } = await setUp(makeStore);
    const t1 = await store.addTag(householdId, { name: `${prefix} A`, color: "blue" });
    const t2 = await store.addTag(householdId, { name: `${prefix} B`, color: "red" });
    const input = {
      accountId: ids.checking,
      date: "2026-10-05",
      amount: -1_000,
      payee: `${prefix} tagged`,
      memo: "",
      isIncome: false,
      allocations: [{ envelopeId: ids.a, amount: -1_000 }],
    } satisfies TransactionInput;
    await store.saveTransaction(householdId, { ...input, tagIds: [t1, t2, t1] });
    const find = async () =>
      (await store.load())!.transactions.find((t) => t.payee === input.payee)!;
    let tx = await find();
    expect(tx.tagIds.toSorted()).toEqual([t1, t2].toSorted());
    // Left out = kept.
    await store.saveTransaction(householdId, { ...input, id: tx.id, amount: -1_000 });
    expect((await find()).tagIds).toHaveLength(2);
    await store.saveTransaction(householdId, { ...input, id: tx.id, tagIds: [t2] });
    tx = await find();
    expect(tx.tagIds).toEqual([t2]);
    await rejects(
      store.saveTransaction(householdId, { ...input, id: tx.id, tagIds: [crypto.randomUUID()] }),
      /Tag not found/,
    );
    // Deleting a tag takes it off its transactions.
    await store.deleteTag(t2);
    expect((await find()).tagIds).toEqual([]);
  });

  it("keeps each side of a transfer's own tags", async () => {
    const { store, householdId, ids, side, prefix } = await setUp(makeStore);
    const t1 = await store.addTag(householdId, { name: `${prefix} A`, color: "blue" });
    await store.saveTransfer({
      transferId: null,
      sides: [{ ...side(ids.checking, -3_000), tagIds: [t1] }, side(ids.savings, 3_000)],
    });
    const sides = async () =>
      (await store.load())!.transactions.filter(
        (t) =>
          t.payee === prefix && t.isTransfer && [ids.checking, ids.savings].includes(t.accountId),
      );
    let [out, into] = (await sides()).toSorted((a, b) => a.amount - b.amount);
    expect(out!.tagIds).toEqual([t1]);
    expect(into!.tagIds).toEqual([]);
    // An edit that leaves a side's tags out keeps them.
    await store.saveTransfer({
      transferId: out!.transferId,
      sides: [
        { ...side(ids.checking, -4_000), id: out!.id },
        { ...side(ids.savings, 4_000), id: into!.id, tagIds: [t1] },
      ],
    });
    [out, into] = (await sides()).toSorted((a, b) => a.amount - b.amount);
    expect(out!.tagIds).toEqual([t1]);
    expect(into!.tagIds).toEqual([t1]);
  });

  it("saves a transaction's reconciled mark, keeping it when left out", async () => {
    const { store, householdId, ids, prefix } = await setUp(makeStore);
    const input = {
      accountId: ids.checking,
      date: "2026-10-05",
      amount: -1_000,
      payee: `${prefix} reconciled`,
      memo: "",
      isIncome: false,
      allocations: [],
    } satisfies TransactionInput;
    const find = async () =>
      (await store.load())!.transactions.find((t) => t.payee === input.payee)!;
    await store.saveTransaction(householdId, input);
    let tx = await find();
    expect(tx.reconciled).toBe(false);
    await store.saveTransaction(householdId, { ...input, id: tx.id, reconciled: true });
    expect((await find()).reconciled).toBe(true);
    // Left out = kept.
    await store.saveTransaction(householdId, { ...input, id: tx.id, amount: -2_000 });
    tx = await find();
    expect(tx).toMatchObject({ reconciled: true, amount: -2_000 });
    await store.saveTransaction(householdId, { ...input, id: tx.id, reconciled: false });
    expect((await find()).reconciled).toBe(false);
  });

  it("finishes a statement only at a $0.00 difference, in date order, undoing only the latest", async () => {
    const { store, ids, save, prefix } = await setUp(makeStore);
    await save(ids.checking, -1_000, []);
    const load = async () => (await store.load())!;
    const tx = (await load()).transactions.find(
      (t) => t.accountId === ids.checking && t.payee === prefix,
    )!;
    const statementsOf = async () =>
      (await load()).statements
        .filter((s) => s.accountId === ids.checking)
        .sort((a, b) => a.endDate.localeCompare(b.endDate));

    await expect(store.finishStatement(ids.checking, "2026-09-30", 100_000, [])).rejects.toThrow(
      STATEMENT_MESSAGES.beforeOpening,
    );
    // Off by a cent: nothing is saved, not even the tick.
    await expect(
      store.finishStatement(ids.checking, "2026-10-31", 99_001, [tx.id]),
    ).rejects.toThrow(STATEMENT_MESSAGES.mismatch);
    expect((await load()).transactions.find((t) => t.id === tx.id)!.reconciled).toBe(false);
    // A row of another account (or after the end date) cannot be ticked in.
    await expect(store.finishStatement(ids.savings, "2026-10-31", 99_000, [tx.id])).rejects.toThrow(
      STATEMENT_MESSAGES.rowNotInStatement,
    );
    await expect(
      store.finishStatement(ids.checking, "2026-10-04", 99_000, [tx.id]),
    ).rejects.toThrow(STATEMENT_MESSAGES.rowNotInStatement);

    const first = await store.finishStatement(ids.checking, "2026-10-31", 99_000, [tx.id]);
    expect((await load()).transactions.find((t) => t.id === tx.id)!.reconciled).toBe(true);
    expect(await statementsOf()).toMatchObject([
      { id: first, endDate: "2026-10-31", balance: 99_000 },
    ]);
    await expect(store.finishStatement(ids.checking, "2026-10-31", 99_000, [])).rejects.toThrow(
      STATEMENT_MESSAGES.notAfterLatest,
    );
    const second = await store.finishStatement(ids.checking, "2026-11-30", 99_000, []);

    await expect(store.undoStatement(first)).rejects.toThrow(STATEMENT_MESSAGES.notLatest);
    await store.undoStatement(second);
    expect((await statementsOf()).map((s) => s.id)).toEqual([first]);
    // Undoing keeps the rows' reconciled mark.
    await store.undoStatement(first);
    expect(await statementsOf()).toEqual([]);
    expect((await load()).transactions.find((t) => t.id === tx.id)!.reconciled).toBe(true);
  });

  it("marks imported and matched transactions reconciled, leaving dates a statement covers alone", async () => {
    const { store, ids, save, prefix } = await setUp(makeStore);
    const mine = async () =>
      (await store.load())!.transactions.filter((t) => t.accountId === ids.checking);
    const bankRow = (date: string, amount: number, matchId: string | null = null) => ({
      date,
      amount,
      payee: prefix,
      memo: "",
      importKey: `fp:${prefix}|${date}|${amount}`,
      isIncome: false,
      matchId,
    });
    const marks = async () =>
      Object.fromEntries((await mine()).map((t) => [t.amount, t.reconciled]));

    // No statement yet: new and matched rows are both marked.
    await save(ids.checking, -1_000, []); // typed, 2026-10-05
    const typed = (await mine())[0]!;
    await store.importTransactions(ids.checking, BATCH_FORMAT, [
      bankRow("2026-10-06", -1_000, typed.id),
      bankRow("2026-10-07", -2_000),
    ]);
    expect(await marks()).toEqual({ [-1_000]: true, [-2_000]: true });

    // A statement through October 31 matched without the next ones.
    await store.finishStatement(ids.checking, "2026-10-31", 97_000, []);
    await save(ids.checking, -3_000, []);
    const late = (await mine()).find((t) => t.amount === -3_000)!;
    await store.importTransactions(ids.checking, BATCH_FORMAT, [
      bankRow("2026-11-02", -3_000, late.id), // posted later, but keeps its own date
      bankRow("2026-10-31", -4_000),
      bankRow("2026-11-01", -5_000),
    ]);
    expect(await marks()).toEqual({
      [-1_000]: true,
      [-2_000]: true,
      [-3_000]: false,
      [-4_000]: false,
      [-5_000]: true,
    });
  });

  it("puts only a card purchase without an envelope on card debt", async () => {
    const { store, householdId, ids, side, prefix } = await setUp(makeStore);
    const input = {
      accountId: ids.visa,
      date: "2026-10-05",
      amount: -300_000,
      payee: `${prefix} card debt`,
      memo: "Water heater",
      isIncome: false,
      onCardDebt: true,
      allocations: [],
    } satisfies TransactionInput;
    const find = async () =>
      (await store.load())!.transactions.find((t) => t.payee === input.payee)!;
    await store.saveTransaction(householdId, input);
    let tx = await find();
    expect(tx).toMatchObject({ onCardDebt: true, amount: -300_000, allocations: [] });

    const onlyCardPurchase = /Only a card purchase without an envelope/;
    await rejects(
      store.saveTransaction(householdId, { ...input, id: tx.id, accountId: ids.checking }),
      onlyCardPurchase,
    );
    await rejects(
      store.saveTransaction(householdId, {
        ...input,
        id: tx.id,
        allocations: [{ envelopeId: ids.a, amount: -300_000 }],
      }),
      onlyCardPurchase,
    );
    await rejects(
      store.saveTransaction(householdId, { ...input, id: tx.id, amount: 300_000 }),
      onlyCardPurchase,
    );
    expect((await find()).onCardDebt).toBe(true);

    // Left out = not on card debt.
    await store.saveTransaction(householdId, { ...input, id: tx.id, onCardDebt: undefined });
    expect((await find()).onCardDebt).toBe(false);

    // Made a transfer (a cash advance), it is no longer on card debt.
    await store.saveTransaction(householdId, { ...input, id: tx.id });
    tx = await find();
    await store.saveTransfer({
      transferId: null,
      sides: [
        { ...side(ids.visa, -300_000), id: tx.id, payee: input.payee },
        side(ids.checking, 300_000),
      ],
    });
    expect(await find()).toMatchObject({ isTransfer: true, onCardDebt: false });
  });

  it("saves each side of a transfer's own reconciled mark", async () => {
    const { store, ids, side, prefix } = await setUp(makeStore);
    await store.saveTransfer({
      transferId: null,
      sides: [{ ...side(ids.checking, -3_000), reconciled: true }, side(ids.savings, 3_000)],
    });
    const sides = async () =>
      (await store.load())!.transactions
        .filter(
          (t) =>
            t.payee === prefix && t.isTransfer && [ids.checking, ids.savings].includes(t.accountId),
        )
        .toSorted((a, b) => a.amount - b.amount);
    let [out, into] = await sides();
    expect(out!.reconciled).toBe(true);
    expect(into!.reconciled).toBe(false);
    await store.saveTransfer({
      transferId: out!.transferId,
      sides: [
        { ...side(ids.checking, -3_000), id: out!.id },
        { ...side(ids.savings, 3_000), id: into!.id, reconciled: true },
      ],
    });
    [out, into] = await sides();
    expect(out!.reconciled).toBe(true);
    expect(into!.reconciled).toBe(true);
  });

  it("tags and untags ticked transactions in one step", async () => {
    const { store, householdId, ids, save, prefix } = await setUp(makeStore);
    const t1 = await store.addTag(householdId, { name: `${prefix} A`, color: "blue" });
    await save(ids.checking, -1_000, []);
    await save(ids.tracking, -2_000, []);
    const mine = (await store.load())!.transactions
      .filter((t) => t.payee === prefix)
      .map((t) => t.id);
    expect(await store.tagTransactions(mine, t1, true)).toBe(2);
    expect(await store.tagTransactions(mine, t1, true)).toBe(0);
    expect(await store.tagTransactions(mine.slice(0, 1), t1, false)).toBe(1);
    await rejects(store.tagTransactions(mine, crypto.randomUUID(), true), /Tag not found/);
  });

  it("allows at most 20 tags on a transaction", async () => {
    const { store, householdId, ids, prefix } = await setUp(makeStore);
    const tagIds: string[] = [];
    for (let n = 0; n < 21; n++) {
      tagIds.push(await store.addTag(householdId, { name: `${prefix} ${n}`, color: "grey" }));
    }
    await rejects(
      store.saveTransaction(householdId, {
        accountId: ids.checking,
        date: "2026-10-05",
        amount: -1_000,
        payee: prefix,
        memo: "",
        isIncome: false,
        allocations: [],
        tagIds,
      }),
      /at most 20 tags/,
    );
  });

  it("remembers typed payees, never imported bank rows or transfers", async () => {
    const { store, householdId, ids, side, prefix } = await setUp(makeStore);
    const typed = (payee: string, id?: string) =>
      store.saveTransaction(householdId, {
        id,
        accountId: ids.checking,
        date: "2026-10-05",
        amount: -1_000,
        payee,
        memo: "",
        isIncome: false,
        allocations: [],
      });
    const listed = async () =>
      (await store.load())!.payees.map((p) => p.name).filter((n) => n.startsWith(prefix));

    await typed(`${prefix} Shop `);
    await typed(`${prefix} SHOP`);
    expect(await listed()).toEqual([`${prefix} Shop`]);

    await store.importTransactions(
      ids.checking,
      {
        version: 1,
        hasHeader: true,
        headers: ["date", "description", "amount"],
        columnCount: 3,
        date: 0,
        dateOrder: "YMD",
        description: 1,
        memo: -1,
        amount: { kind: "signed", column: 2, flip: false },
        bankId: -1,
      },
      [
        {
          date: "2026-10-07",
          amount: -2_500,
          payee: `${prefix} POS BANK ROW`,
          memo: "",
          importKey: `p-${prefix}`,
          isIncome: false,
          matchId: null,
        },
      ],
    );
    await store.saveTransfer({
      transferId: null,
      sides: [
        { ...side(ids.checking, -3_000), payee: `${prefix} Move` },
        { ...side(ids.savings, 3_000), payee: `${prefix} Move` },
      ],
    });
    expect(await listed()).toEqual([`${prefix} Shop`]);

    // Fixing an imported row's payee in the form lists the new name.
    const imported = (await store.load())!.transactions.find(
      (t) => t.payee === `${prefix} POS BANK ROW`,
    )!;
    await typed(`${prefix} Bank`, imported.id);
    expect((await listed()).sort()).toEqual([`${prefix} Bank`, `${prefix} Shop`]);
  });

  it("renames a payee on its transactions, merges same names and deletes from the list only", async () => {
    const { store, householdId, ids, prefix } = await setUp(makeStore);
    const typed = (payee: string) =>
      store.saveTransaction(householdId, {
        accountId: ids.checking,
        date: "2026-10-05",
        amount: -1_000,
        payee,
        memo: "",
        isIncome: false,
        allocations: [],
      });
    await typed(`${prefix} Old`);
    await typed(`${prefix} old`);
    await typed(`${prefix} Other`);
    const state = async () => {
      const data = (await store.load())!;
      const mine = (name: string) => name.startsWith(prefix);
      return {
        payees: data.payees.filter((p) => mine(p.name)),
        names: data.transactions
          .filter((t) => t.accountId === ids.checking && mine(t.payee))
          .map((t) => t.payee)
          .sort(),
      };
    };
    const idOf = async (name: string) => (await state()).payees.find((p) => p.name === name)!.id;

    await store.renamePayee(await idOf(`${prefix} Old`), ` ${prefix} New `);
    let now = await state();
    expect(now.payees.map((p) => p.name).sort()).toEqual([`${prefix} New`, `${prefix} Other`]);
    expect(now.names).toEqual([`${prefix} New`, `${prefix} New`, `${prefix} Other`]);

    // Renaming to another payee's name (any case) merges them into one.
    await store.renamePayee(await idOf(`${prefix} New`), `${prefix} OTHER`);
    now = await state();
    expect(now.payees.map((p) => p.name)).toEqual([`${prefix} OTHER`]);
    expect(now.names).toEqual(Array(3).fill(`${prefix} OTHER`));

    await rejects(store.renamePayee(now.payees[0]!.id, "   "), /name/);
    await rejects(store.renamePayee(crypto.randomUUID(), `${prefix} X`), /Payee not found/);

    await store.deletePayee(now.payees[0]!.id);
    now = await state();
    expect(now.payees).toEqual([]);
    expect(now.names).toEqual(Array(3).fill(`${prefix} OTHER`));
  });

  it("merges several payees into one name, with any payee already named so", async () => {
    const { store, householdId, ids, prefix } = await setUp(makeStore);
    const typed = (payee: string) =>
      store.saveTransaction(householdId, {
        accountId: ids.checking,
        date: "2026-10-05",
        amount: -1_000,
        payee,
        memo: "",
        isIncome: false,
        allocations: [],
      });
    for (const name of ["Amzn", "amzn", "Amazon.com", "AMAZON", "Bakery", "Cafe"]) {
      await typed(`${prefix} ${name}`);
    }
    const state = async () => {
      const data = (await store.load())!;
      const mine = (name: string) => name.startsWith(prefix);
      return {
        payees: data.payees.filter((p) => mine(p.name)),
        names: data.transactions
          .filter((t) => t.accountId === ids.checking && mine(t.payee))
          .map((t) => t.payee)
          .sort(),
      };
    };
    const idOf = async (name: string) =>
      (await state()).payees.find((p) => p.name === `${prefix} ${name}`)!.id;

    // "AMAZON" is not chosen but has the name: it joins and is the one kept.
    const amazon = await idOf("AMAZON");
    await store.mergePayees([await idOf("Amzn"), await idOf("Amazon.com")], ` ${prefix} Amazon `);
    let now = await state();
    expect(now.payees.map((p) => [p.id === amazon, p.name]).sort()).toEqual([
      [false, `${prefix} Bakery`],
      [false, `${prefix} Cafe`],
      [true, `${prefix} Amazon`],
    ]);
    expect(now.names).toEqual([
      ...Array(4).fill(`${prefix} Amazon`),
      `${prefix} Bakery`,
      `${prefix} Cafe`,
    ]);

    // A new name: the first chosen is kept.
    const bakery = await idOf("Bakery");
    await store.mergePayees([bakery, await idOf("Cafe")], `${prefix} Food`);
    now = await state();
    expect(now.payees.map((p) => [p.id === bakery, p.name]).sort()).toEqual([
      [false, `${prefix} Amazon`],
      [true, `${prefix} Food`],
    ]);
    expect(now.names.filter((n) => n === `${prefix} Food`)).toHaveLength(2);

    await rejects(store.mergePayees([bakery], `${prefix} X`), /at least two/);
    await rejects(store.mergePayees([bakery, bakery], `${prefix} X`), /at least two/);
    await rejects(store.mergePayees([bakery, amazon], "  "), /name/);
    await rejects(
      store.mergePayees([bakery, crypto.randomUUID()], `${prefix} X`),
      /Payee not found/,
    );
    expect((await state()).payees).toHaveLength(2);
  });

  it("lists the owner and keeps the owner in the household", async () => {
    const store = await makeStore();
    const session = (await store.getSession())!;
    const householdId = (await store.load())!.household.id;
    const people = await store.loadPeople(householdId);
    expect(people.members.find((m) => m.userId === session.userId)?.role).toBe("owner");
    expect(people.members[0]?.role).toBe("owner");

    await rejects(store.leaveHousehold(householdId), /owner can't leave/);
    await rejects(store.removeMember(householdId, session.userId), /Member not found/);
    await rejects(store.removeMember(householdId, crypto.randomUUID()), /Member not found/);
    await rejects(store.cancelInvite(crypto.randomUUID()), /Invite not found/);
    await rejects(store.acceptInvite(crypto.randomUUID()), /Invite not found/);
    await rejects(store.declineInvite(crypto.randomUUID()), /Invite not found/);
    expect((await store.load())!.household.id).toBe(householdId);
  });
  it("keeps two budgets apart, from a backup and from scratch", async () => {
    const { store, householdId, ids, save } = await setUp(makeStore);
    await save(ids.checking, -2_500, [[ids.a, -2_500]]);
    const before = (await store.load(householdId))!;
    const backup = await store.exportBackup(householdId);
    const made: string[] = [];
    try {
      // From scratch: nothing of the first budget, in any list.
      const scratch = await store.createBudget({ name: "Scratch" });
      made.push(scratch);
      const empty = (await store.load(scratch))!;
      expect(empty.household.name).toBe("Scratch");
      for (const [list, rows] of Object.entries(empty)) {
        if (["household", "groups", "envelopes"].includes(list)) continue;
        expect(rows, list).toEqual([]);
      }
      const firstGroups = new Set(before.groups.map((g) => g.id));
      expect(empty.groups.some((g) => firstGroups.has(g.id))).toBe(false);

      // From a backup: as many rows of each kind, none with the same id.
      const copy = await store.createBudget({ name: "Copy", backup, toAssign: true });
      made.push(copy);
      const copied = (await store.load(copy))!;
      expect(copied.household).toMatchObject({ name: "Copy", setupStep: "assign" });
      for (const [list, rows] of Object.entries(before)) {
        if (!Array.isArray(rows)) continue;
        expect(copied[list as "accounts"], list).toHaveLength(rows.length);
      }
      const oldIds = new Set(before.transactions.map((t) => t.id));
      expect(copied.transactions.some((t) => oldIds.has(t.id))).toBe(false);

      // Rows of one budget can't be used in the other.
      const spend = {
        date: "2026-10-05",
        amount: -100,
        payee: "Shop",
        memo: "",
        isIncome: false,
      };
      const copiedAccount = copied.accounts.find((a) => a.type === "checking" && a.onBudget)!;
      await rejects(
        store.saveTransaction(copy, { ...spend, accountId: ids.checking, allocations: [] }),
        /./,
      );
      await rejects(
        store.saveTransaction(copy, {
          ...spend,
          accountId: copiedAccount.id,
          allocations: [{ envelopeId: ids.a, amount: -100 }],
        }),
        /./,
      );

      // Changing one leaves the other exactly as it was.
      await store.addTag(copy, { name: `tag-${Date.now()}`, color: "red" });
      await store.setExpectedIncome(copy, "2030-02", 5_000);
      await store.saveTransaction(copy, {
        ...spend,
        accountId: copiedAccount.id,
        allocations: [],
      });
      expect(await store.load(householdId)).toEqual(before);

      // A broken file leaves no budget behind.
      const broken = structuredClone(backup);
      broken.transaction_allocations[0]!.amount += 1;
      await rejects(store.createBudget({ name: "Broken", backup: broken }), /./);
      const listed = await store.listBudgets();
      expect(listed.slice(0, 2).map((b) => b.id)).toEqual([copy, scratch]);
      expect(listed.at(-1)).toMatchObject({ id: householdId, role: "owner", people: 1 });
      expect(listed).toHaveLength(3);
    } finally {
      for (const id of made) await store.deleteBudget(id);
    }
    expect((await store.listBudgets()).map((b) => b.id)).toEqual([householdId]);
    expect(await store.load(made[0])).toBeNull();
    expect(await store.load(householdId)).toEqual(before);
  });
}
