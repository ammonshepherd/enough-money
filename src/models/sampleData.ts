/**
 * Sample data for the in-memory preview (`VITE_DATA_STORE=memory`), so the
 * app can be looked at without clicking through sign-in, Create household
 * and a dozen Add transaction dialogs. Opened with `?sample` before the `#`:
 * http://localhost:5199/app/?sample
 *
 * Only `store.ts` imports this, inside the memory-store branch that Vite
 * removes from a normal build, so none of it ships to production.
 *
 * Everything is written through the DataStore's own operations (the ones the
 * UI calls), so every rule the store enforces still holds. Amounts and dates
 * are made up and relative to today: last month and this month so far.
 */
import type { DataStore } from "./dataStore";
import { inflowsMatchingRules } from "./incomeRules";
import { addMonths, currentMonth, type Month } from "./month";
import type { Cents } from "./money";
import type { Allocation, IsoDate } from "./types";

export const SAMPLE_EMAIL = "test@example.com";
export const SAMPLE_HOUSEHOLD = "Sample Home";

/** Whether the page was opened with the sample-data switch (`?sample`). */
export function wantsSampleData(search: string): boolean {
  return new URLSearchParams(search).has("sample");
}

const dollars = (amount: number): Cents => Math.round(amount * 100);

/** The envelopes, by group: Planned each month and the bill's due day. */
const GROUPS: { name: string; envelopes: [string, number, number | null][] }[] = [
  {
    name: "Bills",
    envelopes: [
      ["Rent", 1200, 1],
      ["Electric", 95, 18],
      ["Phone", 60, 12],
      ["Car payment", 310, 20],
    ],
  },
  {
    name: "Everyday",
    envelopes: [
      ["Groceries", 450, null],
      ["Gas", 160, null],
      ["Dining out", 120, null],
    ],
  },
  {
    name: "Saving",
    envelopes: [
      ["Emergency fund", 200, null],
      ["Gifts", 50, null],
    ],
  },
];

const PAYCHECK = 1850;

/** What goes on the card's payment envelope each month (last month, this month). */
const CARD_ASSIGNED = [300, 250] as const;

/**
 * One sample transaction. `day` is the day of the month; in this month it
 * is moved back to today if later, or left out when `onlyIfPast` is set.
 * Envelopes are named; several make a split.
 */
interface SampleRow {
  day: number;
  account: "checking" | "card" | "loan";
  payee: string;
  amount: number;
  envelopes?: [string, number][];
  income?: boolean;
  tags?: string[];
  memo?: string;
  onlyIfPast?: boolean;
}

const LAST_MONTH: SampleRow[] = [
  { day: 1, account: "checking", payee: "Acme Payroll", amount: PAYCHECK },
  {
    day: 1,
    account: "checking",
    payee: "Maple Court Apartments",
    amount: -1200,
    envelopes: [["Rent", -1200]],
  },
  {
    day: 4,
    account: "card",
    payee: "FreshMart",
    amount: -132.18,
    envelopes: [["Groceries", -132.18]],
  },
  { day: 6, account: "card", payee: "QuickFuel", amount: -48.2, envelopes: [["Gas", -48.2]] },
  {
    day: 9,
    account: "card",
    payee: "Noodle House",
    amount: -34.8,
    envelopes: [["Dining out", -34.8]],
  },
  {
    day: 11,
    account: "checking",
    payee: "Green Valley Market",
    amount: -96.4,
    envelopes: [["Groceries", -96.4]],
  },
  {
    day: 12,
    account: "card",
    payee: "Brightline Mobile",
    amount: -60,
    envelopes: [["Phone", -60]],
  },
  { day: 15, account: "checking", payee: "Acme Payroll", amount: PAYCHECK },
  {
    day: 16,
    account: "checking",
    payee: "Target",
    amount: -74.25,
    envelopes: [
      ["Groceries", -49.25],
      ["Gifts", -25],
    ],
    tags: ["Holiday"],
    memo: "Groceries and a birthday card",
  },
  {
    day: 18,
    account: "checking",
    payee: "City Power & Light",
    amount: -88.42,
    envelopes: [["Electric", -88.42]],
  },
  {
    day: 20,
    account: "checking",
    payee: "Riverside Auto Loans",
    amount: -310,
    envelopes: [["Car payment", -310]],
  },
  { day: 20, account: "loan", payee: "Payment", amount: 310 },
  { day: 21, account: "card", payee: "QuickFuel", amount: -51.75, envelopes: [["Gas", -51.75]] },
  { day: 23, account: "card", payee: "Online Marketplace", amount: -23.49 },
  {
    day: 24,
    account: "card",
    payee: "FreshMart",
    amount: -118.62,
    envelopes: [["Groceries", -118.62]],
  },
  {
    day: 26,
    account: "card",
    payee: "Taco Corner",
    amount: -62.15,
    envelopes: [["Dining out", -62.15]],
  },
];

const THIS_MONTH: SampleRow[] = [
  { day: 1, account: "checking", payee: "Acme Payroll", amount: PAYCHECK },
  {
    day: 1,
    account: "checking",
    payee: "Maple Court Apartments",
    amount: -1200,
    envelopes: [["Rent", -1200]],
  },
  {
    day: 2,
    account: "card",
    payee: "FreshMart",
    amount: -84.37,
    envelopes: [["Groceries", -84.37]],
  },
  { day: 3, account: "card", payee: "QuickFuel", amount: -45.1, envelopes: [["Gas", -45.1]] },
  {
    day: 4,
    account: "card",
    payee: "Pizza Palace",
    amount: -28.5,
    envelopes: [["Dining out", -28.5]],
  },
  { day: 4, account: "checking", payee: "Corner Coffee", amount: -6.75 },
  {
    day: 5,
    account: "card",
    payee: "Hammer & Nail Hardware",
    amount: -42.99,
    tags: ["Reimbursable"],
  },
  { day: 5, account: "checking", payee: "Venmo from Jordan", amount: 25 },
  { day: 6, account: "card", payee: "Statement credit", amount: 15 },
  {
    day: 7,
    account: "checking",
    payee: "Green Valley Market",
    amount: -61.2,
    envelopes: [["Groceries", -61.2]],
  },
  { day: 15, account: "checking", payee: "Acme Payroll", amount: PAYCHECK, onlyIfPast: true },
  {
    day: 18,
    account: "checking",
    payee: "City Power & Light",
    amount: -91.3,
    envelopes: [["Electric", -91.3]],
    onlyIfPast: true,
  },
  {
    day: 20,
    account: "checking",
    payee: "Riverside Auto Loans",
    amount: -310,
    envelopes: [["Car payment", -310]],
    onlyIfPast: true,
  },
  { day: 20, account: "loan", payee: "Payment", amount: 310, onlyIfPast: true },
];

/** Card payments from checking: [month offset, day, amount]. */
const CARD_PAYMENTS: [0 | -1, number, number][] = [
  [-1, 25, 300],
  [0, 3, 400],
];

const pad = (n: number) => String(n).padStart(2, "0");
const daysIn = (month: Month) => {
  const [year, mon] = month.split("-").map(Number) as [number, number];
  return new Date(year, mon, 0).getDate();
};

/**
 * Signs in as the sample user and fills a new household. Expects a fresh
 * memory store (it fails if the user already has a household).
 */
export async function loadSampleData(store: DataStore, now = new Date()): Promise<void> {
  const thisMonth = currentMonth(now);
  const lastMonth = addMonths(thisMonth, -1);
  const today = now.getDate();
  const dateIn = (month: Month, day: number): IsoDate => {
    const latest = month === thisMonth ? today : daysIn(month);
    return `${month}-${pad(Math.min(day, latest))}`;
  };
  const opened = dateIn(lastMonth, 1);

  await store.signIn(SAMPLE_EMAIL, "sample-password");
  await store.setDisplayName("Alex");
  await store.createBudget({ name: SAMPLE_HOUSEHOLD });
  const fresh = async () => {
    const data = await store.load();
    if (!data) throw new Error("The sample household was not created");
    return data;
  };
  const householdId = (await fresh()).household.id;
  // Set up long ago: its own envelopes in place of the starter ones every
  // new budget gets, and no setup overlay.
  await store.setSetupStep(householdId, "done");
  const starter = await fresh();
  for (const envelope of starter.envelopes) await store.deleteEnvelope(envelope.id);
  for (const group of starter.groups) await store.deleteGroup(group.id);

  // Accounts: the card's payment envelope comes with it (like the trigger).
  await store.addAccount(householdId, {
    name: "Everyday Checking",
    type: "checking",
    openingBalance: dollars(2450),
    openingDate: opened,
  });
  await store.addAccount(householdId, {
    name: "Rewards Visa",
    type: "credit_card",
    openingBalance: -dollars(640),
    openingDate: opened,
  });
  await store.addAccount(householdId, {
    name: "Car loan",
    type: "checking",
    onBudget: false,
    openingBalance: -dollars(8200),
    openingDate: opened,
  });

  // Groups and envelopes, after the card payments group.
  for (const [index, group] of GROUPS.entries()) {
    await store.addGroup(householdId, group.name, index + 1);
    const groupId = (await fresh()).groups.find((g) => g.name === group.name)!.id;
    for (const [position, [name]] of group.envelopes.entries()) {
      await store.addEnvelope(householdId, groupId, name, position);
    }
  }

  let data = await fresh();
  const accountId = {
    checking: data.accounts.find((a) => a.name === "Everyday Checking")!.id,
    card: data.accounts.find((a) => a.name === "Rewards Visa")!.id,
    loan: data.accounts.find((a) => a.name === "Car loan")!.id,
  };
  const envelopeId = (name: string) => data.envelopes.find((e) => e.name === name)!.id;
  const cardEnvelope = data.envelopes.find((e) => e.cardAccountId === accountId.card)!.id;

  // Due days, Expected income, Planned and Assigned for both months.
  for (const group of GROUPS) {
    for (const [name, , dueDay] of group.envelopes) {
      if (dueDay !== null) await store.setDue(envelopeId(name), { repeat: "month", day: dueDay });
    }
  }
  await store.setDue(cardEnvelope, { repeat: "month", day: 25 });
  for (const [index, month] of [lastMonth, thisMonth].entries()) {
    await store.setExpectedIncome(householdId, month, dollars(PAYCHECK * 2));
    await store.setPlannedAmounts(
      householdId,
      month,
      GROUPS.flatMap((g) => g.envelopes).map(([name, planned]) => ({
        envelopeId: envelopeId(name),
        planned: dollars(planned),
      })),
    );
    for (const [name, planned] of GROUPS.flatMap((g) => g.envelopes)) {
      await store.adjustEnvelopeMonth(envelopeId(name), month, { assigned: dollars(planned) });
    }
    await store.adjustEnvelopeMonth(cardEnvelope, month, {
      assigned: dollars(CARD_ASSIGNED[index]!),
    });
  }

  // A goal for the emergency fund, six months out.
  await store.setGoal(householdId, envelopeId("Emergency fund"), {
    kind: "by_date",
    amount: dollars(1000),
    repeatMonths: null,
    date: dateIn(addMonths(thisMonth, 6), 1),
  });

  // Tags, then the transactions.
  const tagId = new Map<string, string>();
  tagId.set("Holiday", await store.addTag(householdId, { name: "Holiday", color: "red" }));
  tagId.set(
    "Reimbursable",
    await store.addTag(householdId, { name: "Reimbursable", color: "blue" }),
  );

  const rows = [
    ...LAST_MONTH.map((row) => ({ row, month: lastMonth })),
    ...THIS_MONTH.filter((row) => !row.onlyIfPast || row.day <= today).map((row) => ({
      row,
      month: thisMonth,
    })),
  ];
  for (const { row, month } of rows) {
    const allocations: Allocation[] = (row.envelopes ?? []).map(([name, amount]) => ({
      envelopeId: envelopeId(name),
      amount: dollars(amount),
    }));
    await store.saveTransaction(householdId, {
      accountId: accountId[row.account],
      date: dateIn(month, row.day),
      amount: dollars(row.amount),
      payee: row.payee,
      memo: row.memo ?? "",
      isIncome: row.income ?? false,
      allocations,
      tagIds: (row.tags ?? []).map((name) => tagId.get(name)!),
      // Last month is reconciled with the bank; this month not yet.
      reconciled: month === lastMonth,
    });
  }
  for (const [offset, day, amount] of CARD_PAYMENTS) {
    const month = addMonths(thisMonth, offset);
    const date = dateIn(month, day);
    await store.saveTransfer({
      transferId: null,
      sides: [
        {
          accountId: accountId.checking,
          date,
          amount: -dollars(amount),
          payee: "Rewards Visa payment",
          memo: "",
          reconciled: offset === -1,
        },
        {
          accountId: accountId.card,
          date,
          amount: dollars(amount),
          payee: "Payment, thank you",
          memo: "",
          reconciled: offset === -1,
        },
      ],
    });
  }

  // The income rule marks the paychecks as Income, as Manage → Income Rules does.
  await store.addIncomeRule(householdId, { pattern: "payroll", accountId: accountId.checking });
  data = await fresh();
  await store.markIncome(inflowsMatchingRules(data).map((tx) => tx.id));
}

/**
 * The preview store: with `?sample` in the address, every call waits until
 * the sample data is loaded, so the app opens signed in with it. The data is
 * loaded again on every page load (the memory store forgets on reload), so a
 * reload starts from the same sample.
 */
export function withSampleData(store: DataStore, search: string): DataStore {
  if (!wantsSampleData(search)) return store;
  const ready = loadSampleData(store).catch((error: unknown) => {
    console.error("Sample data could not be loaded", error);
  });
  return new Proxy(store, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver) as unknown;
      // onSessionChange answers at once (it only subscribes); the rest wait.
      if (typeof value !== "function" || key === "onSessionChange") return value;
      return async (...args: unknown[]) => {
        await ready;
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}
