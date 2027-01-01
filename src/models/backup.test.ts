import type { BudgetData } from "./types";
import { describe, expect, it } from "vitest";
import {
  BackupError,
  backupFileName,
  envelopesToReplace,
  replaceEnvelopesQuestion,
  isEmptyHousehold,
  parseBackup,
  summarizeBackup,
  validateBackup,
  withFreshIds,
  type Backup,
} from "./backup";

/** A small valid backup: checking, a card with its payment envelope, a split, a transfer. */
function sample(): Backup {
  return {
    format: "enough-money-backup",
    version: 1,
    exported_at: "2030-02-01T12:00:00Z",
    household: { name: "Home" },
    accounts: [
      {
        id: "chk",
        name: "Checking",
        type: "checking",
        opening_balance: 100_000,
        opening_date: "2030-01-01",
        on_budget: true,
        closed_at: null,
        import_format: { dateColumn: 0 },
        created_at: "2030-01-01T00:00:00Z",
      },
      {
        id: "visa",
        name: "Visa",
        type: "credit_card",
        opening_balance: -5_000,
        opening_date: "2030-01-01",
        on_budget: true,
        closed_at: null,
        import_format: null,
        created_at: "2030-01-01T00:00:01Z",
      },
    ],
    category_groups: [
      { id: "g1", name: "Everyday", position: 0, created_at: null },
      { id: "g2", name: "Cards", position: 1, created_at: null },
    ],
    categories: [
      {
        id: "food",
        group_id: "g1",
        name: "Food",
        position: 0,
        card_account_id: null,
        due_day: 15,
        created_at: null,
      },
      {
        id: "fun",
        group_id: "g1",
        name: "Fun",
        position: 1,
        card_account_id: null,
        created_at: null,
      },
      {
        id: "pay",
        group_id: "g2",
        name: "Visa payment",
        position: 0,
        card_account_id: "visa",
        due_day: 31,
        created_at: null,
      },
    ],
    category_months: [
      { category_id: "food", month: "2030-01", assigned: 20_000, released: 0, planned: 25_000 },
      { category_id: "fun", month: "2030-03", assigned: 0, released: 0, planned: 0 },
    ],
    transactions: [
      tx({ id: "pay1", amount: 300_000, is_income: true, date: "2030-01-02" }),
      tx({ id: "split", amount: -3_000, reconciled: true, import_key: "bank-1", source: "csv" }),
      tx({ id: "out", amount: -10_000, is_transfer: true, transfer_id: "t1" }),
      tx({ id: "in", account_id: "visa", amount: 10_000, is_transfer: true, transfer_id: "t1" }),
      tx({ id: "credit", account_id: "visa", amount: 500, date: "2030-02-03" }),
    ],
    transaction_allocations: [
      { transaction_id: "split", category_id: "food", amount: -1_000 },
      { transaction_id: "split", category_id: "fun", amount: -2_000 },
    ],
    income_rules: [{ pattern: "payroll", account_id: "chk", created_at: null }],
    tags: [
      { id: "trip", name: "Trip", color: "blue", created_at: null },
      { id: "work", name: "Work", color: "grey", created_at: null },
    ],
    transaction_tags: [
      { transaction_id: "split", tag_id: "trip" },
      { transaction_id: "out", tag_id: "work" },
    ],
    envelope_goals: [
      {
        category_id: "fun",
        amount: 50_000,
        goal_date: "2030-06-30",
        archived_at: "2030-02-01T00:00:00Z",
        created_at: null,
      },
      {
        category_id: "fun",
        amount: 80_000,
        goal_date: "2030-12-31",
        archived_at: null,
        created_at: null,
      },
    ],
    payees: [
      { name: "Corner Café", created_at: null },
      { name: "Market", created_at: "2030-01-05T10:00:00Z" },
    ],
    month_plans: [
      { month: "2030-01", expected_income: 420_000 },
      { month: "2030-02", expected_income: 0 },
    ],
    account_statements: [
      { account_id: "chk", end_date: "2030-01-31", balance: 95_000, created_at: null },
      { account_id: "visa", end_date: "2030-01-15", balance: -4_200, created_at: null },
    ],
  };
}

function tx(fields: Partial<Backup["transactions"][number]>): Backup["transactions"][number] {
  return {
    id: "x",
    account_id: "chk",
    date: "2030-01-05",
    amount: -1,
    payee: "Shop",
    memo: "",
    is_transfer: false,
    is_income: false,
    transfer_id: null,
    voided: false,
    import_key: null,
    reconciled: false,
    source: "manual",
    created_at: null,
    ...fields,
  };
}

/** Expects the changed sample to be refused with a message containing `text`. */
function refuses(change: (b: Backup) => void, text: string) {
  const b = sample();
  change(b);
  expect(() => validateBackup(b)).toThrow(BackupError);
  expect(() => validateBackup(b)).toThrow(text);
}

describe("validateBackup", () => {
  it("accepts a valid backup", () => {
    expect(validateBackup(sample())).toEqual(sample());
  });

  it("reads files from before v0.59.0 under the new format name", () => {
    const old = { ...sample(), format: "budget-buddy-backup" };
    expect(validateBackup(old)).toEqual(sample());
  });

  it("refuses files that are not a backup this version can read", () => {
    expect(() => parseBackup("not json")).toThrow("not a JSON file");
    expect(() => parseBackup('{"format":"other"}')).toThrow("not an EnoughMoney backup");
    expect(() => parseBackup(JSON.stringify({ ...sample(), version: 2 }))).toThrow("version");
    refuses((b) => delete (b as Partial<Backup>).transactions, "transactions list is missing");
    refuses((b) => (b.household.name = " "), "household name");
  });

  it("takes a month with money moved into Saved (Released below $0.00)", () => {
    const data = sample();
    data.category_months[0]!.released = -5_000;
    expect(validateBackup(data).category_months[0]!.released).toBe(-5_000);
  });

  it("checks each field's type and limits", () => {
    refuses((b) => (b.transactions[0]!.amount = 0), "bad amount");
    refuses((b) => (b.transactions[0]!.amount = 1.5), "bad amount");
    refuses((b) => (b.transactions[0]!.date = "2030-13-01"), "bad date");
    refuses((b) => (b.category_months[0]!.planned = -1), "bad planned");
    refuses((b) => (b.category_months[0]!.month = "2030-1"), "bad month");
    refuses((b) => ((b.accounts[0] as { type: string }).type = "savings"), "bad type");
    refuses((b) => ((b.transactions[0] as { source: string }).source = "api"), "bad source");
    refuses((b) => (b.income_rules[0]!.pattern = "x"), "bad pattern");
  });

  it("checks what the database keeps unique", () => {
    refuses((b) => (b.categories[1]!.id = "food"), "envelope id appears twice");
    refuses(
      (b) => b.category_months.push({ ...b.category_months[0]! }),
      "envelope month appears twice",
    );
    refuses((b) => (b.transaction_allocations[1]!.category_id = "food"), "envelope in one split");
    refuses(
      (b) => (b.transactions[0]!.import_key = "bank-1"),
      "bank import key in one account appears twice",
    );
    // The same import key in another account is fine.
    const b = sample();
    b.transactions[4]!.import_key = "bank-1";
    expect(() => validateBackup(b)).not.toThrow();
  });

  it("checks every link points at something in the file", () => {
    refuses((b) => (b.categories[0]!.group_id = "nope"), "missing group");
    refuses((b) => (b.category_months[0]!.category_id = "nope"), "has no envelope");
    refuses((b) => (b.transactions[0]!.account_id = "nope"), "missing account");
    refuses((b) => (b.transaction_allocations[0]!.category_id = "nope"), "missing envelope");
    refuses((b) => (b.transaction_allocations[0]!.transaction_id = "nope"), "missing transaction");
    refuses((b) => (b.income_rules[0]!.account_id = "nope"), "missing account");
  });

  it("needs exactly one payment envelope per card, and nothing allocated to it", () => {
    refuses((b) => b.categories.pop(), "has no payment envelope");
    refuses(
      (b) => b.categories.push({ ...b.categories[2]!, id: "pay2", position: 1 }),
      "two payment envelopes",
    );
    refuses((b) => (b.categories[0]!.card_account_id = "chk"), "pays a missing card");
    refuses((b) => (b.transaction_allocations[0]!.category_id = "pay"), "payment envelope");
  });

  it("checks transfers come in cancelling pairs", () => {
    refuses((b) => (b.transactions[3]!.amount = 9_000), "two sides");
    refuses((b) => (b.transactions[3]!.account_id = "chk"), "two sides");
    refuses((b) => b.transactions.splice(3, 1), "two sides");
    refuses((b) => (b.transactions[2]!.transfer_id = null), "half marked");
  });

  it("checks splits, Income and card credits like the database", () => {
    refuses((b) => (b.transaction_allocations[0]!.amount = -500), "do not add up");
    refuses((b) => (b.transaction_allocations[0]!.amount = 1_000), "other way");
    refuses((b) => (b.transactions[1]!.is_income = true), "marked Income but cannot be");
    refuses((b) => (b.transactions[4]!.is_income = true), "marked Income but cannot be");
    refuses((b) => (b.transactions[1]!.on_card_debt = true), "not a card purchase");
    refuses((b) => (b.transactions[4]!.on_card_debt = true), "not a card purchase");
    refuses(
      (b) =>
        b.transaction_allocations.push({
          transaction_id: "pay1",
          category_id: "food",
          amount: 300_000,
        }),
      "Income on",
    );
    refuses(
      (b) =>
        b.transaction_allocations.push({
          transaction_id: "credit",
          category_id: "food",
          amount: 500,
        }),
      "card credit",
    );
    refuses(
      (b) =>
        b.transaction_allocations.push({
          transaction_id: "out",
          category_id: "food",
          amount: -10_000,
        }),
      "transfer on",
    );
  });
});

describe("validateBackup with card debt", () => {
  const heater = tx({ id: "heater", account_id: "visa", amount: -300_000, on_card_debt: true });

  it("keeps a card purchase put on card debt, and reads older files as having none", () => {
    const b = sample();
    b.transactions.push(heater);
    expect(validateBackup(b).transactions.at(-1)).toMatchObject({ on_card_debt: true });
    expect(() => validateBackup(sample())).not.toThrow();
  });

  it("refuses card debt in an envelope", () => {
    refuses((b) => {
      b.transactions.push(heater);
      b.transaction_allocations.push({
        transaction_id: "heater",
        category_id: "food",
        amount: -300_000,
      });
    }, "put on card debt is in an envelope");
  });
});

describe("validateBackup with tags", () => {
  it("reads a file made before tags as having none", () => {
    const old: Partial<Backup> = sample();
    delete old.tags;
    delete old.transaction_tags;
    expect(() => validateBackup(old)).not.toThrow();
    expect(withFreshIds(old as Backup).tags).toEqual([]);
  });

  it("checks tags like the database", () => {
    refuses((b) => (b.tags![0]!.name = " Trip"), "bad name");
    refuses((b) => (b.tags![0]!.name = "x".repeat(31)), "bad name");
    refuses((b) => (b.tags![0]!.color = "mauve" as "blue"), "bad color");
    refuses((b) => (b.tags![1]!.name = "TRIP"), "a tag name appears twice");
    refuses((b) => b.transaction_tags!.push({ transaction_id: "split", tag_id: "trip" }), "twice");
    refuses((b) => (b.transaction_tags![0]!.tag_id = "gone"), "missing tag");
    refuses((b) => (b.transaction_tags![0]!.transaction_id = "gone"), "missing transaction");
    refuses((b) => ((b as unknown as Record<string, unknown>).tags = "no"), "tags list");
  });
});

describe("validateBackup with goals", () => {
  it("reads a file made before goals as having none", () => {
    const old: Partial<Backup> = sample();
    delete old.envelope_goals;
    expect(() => validateBackup(old)).not.toThrow();
    expect(withFreshIds(old as Backup).envelope_goals).toEqual([]);
  });

  it("takes monthly and repeating goals", () => {
    const file = sample();
    Object.assign(file.envelope_goals![0]!, { kind: "by_date", repeat_months: 12 });
    Object.assign(file.envelope_goals![1]!, {
      kind: "refill",
      goal_date: null,
      repeat_months: null,
    });
    expect(() => validateBackup(file)).not.toThrow();
  });

  it("checks goals like the database", () => {
    refuses((b) => (b.envelope_goals![1]!.amount = 0), "bad amount");
    refuses((b) => (b.envelope_goals![1]!.goal_date = "2030-13-01"), "bad goal_date");
    refuses((b) => (b.envelope_goals![1]!.goal_date = null), "goal that doesn’t make sense");
    refuses((b) => (b.envelope_goals![1]!.kind = "refill"), "goal that doesn’t make sense");
    refuses((b) => (b.envelope_goals![1]!.repeat_months = 5), "goal that doesn’t make sense");
    refuses((b) => (b.envelope_goals![1]!.category_id = "gone"), "missing envelope");
    refuses((b) => (b.envelope_goals![1]!.category_id = "pay"), "cannot have a goal");
    refuses((b) => (b.envelope_goals![0]!.archived_at = null), "has two goals");
  });
});

describe("validateBackup with payees", () => {
  it("keeps a file made before payees without a list", () => {
    const old: Partial<Backup> = sample();
    delete old.payees;
    expect(() => validateBackup(old)).not.toThrow();
    // Restoring then lists the typed transactions' payees (see restore_backup).
    expect(withFreshIds(old as Backup).payees).toBeUndefined();
  });

  it("checks payees like the database", () => {
    refuses((b) => (b.payees![0]!.name = " Market"), "bad name");
    refuses((b) => (b.payees![0]!.name = ""), "bad name");
    refuses((b) => (b.payees![0]!.name = "x".repeat(201)), "bad name");
    refuses((b) => (b.payees![1]!.name = "corner café"), "a payee name appears twice");
    refuses((b) => ((b as unknown as Record<string, unknown>).payees = "no"), "payees list");
  });
});

describe("validateBackup with Expected income", () => {
  it("reads a file made before Expected income as having none", () => {
    const old: Partial<Backup> = sample();
    delete old.month_plans;
    expect(() => validateBackup(old)).not.toThrow();
  });

  it("checks Expected income like the database", () => {
    refuses((b) => (b.month_plans![0]!.expected_income = -1), "bad expected_income");
    refuses((b) => (b.month_plans![0]!.expected_income = 1.5), "bad expected_income");
    refuses((b) => (b.month_plans![0]!.month = "2030-13"), "bad month");
    refuses((b) => (b.month_plans![1]!.month = "2030-01"), "Expected income appears twice");
  });
});

describe("validateBackup with bank statements", () => {
  it("reads a file made before statements as having none", () => {
    const old: Partial<Backup> = sample();
    delete old.account_statements;
    expect(() => validateBackup(old)).not.toThrow();
  });

  it("checks statements like the database", () => {
    refuses((b) => (b.account_statements![0]!.account_id = "gone"), "missing account");
    refuses((b) => (b.account_statements![0]!.end_date = "2030-02-30x"), "bad end_date");
    refuses((b) => (b.account_statements![0]!.balance = 1.5), "bad balance");
    refuses(
      (b) => (b.account_statements![1] = { ...b.account_statements![0]! }),
      "a statement of one account appears twice",
    );
  });
});

describe("validateBackup with due days", () => {
  it("reads a file made before due days as having none", () => {
    const old = sample();
    for (const e of old.categories) delete e.due_day;
    expect(() => validateBackup(old)).not.toThrow();
  });

  it("checks due days like the database", () => {
    refuses((b) => (b.categories[0]!.due_day = 0), "bad due_day");
    refuses((b) => (b.categories[0]!.due_day = 32), "bad due_day");
    refuses((b) => (b.categories[0]!.due_day = 1.5), "bad due_day");
    expect(() =>
      validateBackup({
        ...sample(),
        categories: sample().categories.map((e) => ({ ...e, due_day: null })),
      }),
    ).not.toThrow();
  });
  it("takes due dates that repeat in other ways and refuses ones that don't fit", () => {
    const repeating = sample();
    Object.assign(repeating.categories[1]!, {
      due_repeat: "week",
      due_every: 2,
      due_on: "2026-12-14",
    });
    Object.assign(repeating.categories[0]!, { due_repeat: "twice_month", due_day2: 30 });
    expect(() => validateBackup(repeating)).not.toThrow();
    refuses(
      (b) => Object.assign(b.categories[1]!, { due_repeat: "week", due_every: 2 }),
      "has a due date that doesn’t make sense",
    );
    refuses(
      (b) => Object.assign(b.categories[0]!, { due_on: "2027-01-01" }),
      "has a due date that doesn’t make sense",
    );
  });
});

describe("withFreshIds", () => {
  it("replaces every id and keeps every link", () => {
    let n = 0;
    const fresh = withFreshIds(sample(), () => `new-${++n}`);
    const text = JSON.stringify(fresh);
    for (const old of [
      "chk",
      "visa",
      "g1",
      "g2",
      "food",
      "fun",
      "pay",
      "split",
      "t1",
      "trip",
      "work",
    ]) {
      expect(text).not.toContain(`"${old}"`);
    }
    expect(() => validateBackup(fresh)).not.toThrow();
    const visa = fresh.accounts[1]!.id;
    expect(fresh.categories[2]!.card_account_id).toBe(visa);
    expect(fresh.transactions[3]!.account_id).toBe(visa);
    expect(fresh.transactions[2]!.transfer_id).toBe(fresh.transactions[3]!.transfer_id);
    expect(fresh.income_rules[0]!.account_id).toBe(fresh.accounts[0]!.id);
    expect(fresh.transaction_tags![0]).toEqual({
      transaction_id: fresh.transactions[1]!.id,
      tag_id: fresh.tags![0]!.id,
    });
    expect(fresh.account_statements![1]).toMatchObject({ account_id: visa, balance: -4_200 });
    expect(fresh.envelope_goals![1]).toMatchObject({
      category_id: fresh.categories[1]!.id,
      amount: 80_000,
      archived_at: null,
    });
    // Everything else is kept.
    expect(fresh.transactions[1]).toMatchObject({
      reconciled: true,
      import_key: "bank-1",
      source: "csv",
    });
  });

  it("does not change the original", () => {
    const original = sample();
    withFreshIds(original);
    expect(original).toEqual(sample());
  });
});

describe("summarizeBackup", () => {
  it("lists the months with transactions or stored amounts", () => {
    expect(summarizeBackup(sample())).toEqual({
      householdName: "Home",
      exportedAt: "2030-02-01T12:00:00Z",
      accounts: 2,
      envelopes: 3,
      transactions: 5,
      incomeRules: 1,
      // March has only an all-zero record, so it is left out.
      months: ["2030-01", "2030-02"],
    });
  });
});

describe("helpers", () => {
  it("names the file after the day", () => {
    expect(backupFileName("2030-02-01")).toBe("enough-money-backup-2030-02-01.json");
  });

  it("calls a household empty with no budget beyond its envelopes", () => {
    const empty = {
      household: { id: "h", name: "Home", setupStep: "done" as const },
      accounts: [],
      groups: [],
      envelopes: [],
      monthPlans: [],
      statements: [],
      envelopeMonths: [],
      transactions: [],
      incomeRules: [],
      tags: [],
      goals: [],
      payees: [],
    };
    expect(isEmptyHousehold(empty)).toBe(true);
    // Envelopes and what belongs only to them don't count (v0.70.0).
    const envelopesOnly = {
      ...empty,
      groups: [{ id: "g", name: "Monthly", position: 0 }],
      envelopes: [
        { id: "e", groupId: "g", name: "Phone", position: 0, cardAccountId: null, due: null },
      ],
      monthPlans: [{ month: "2030-01", expectedIncome: 1 }],
    };
    expect(isEmptyHousehold(envelopesOnly)).toBe(true);
    expect(envelopesToReplace(envelopesOnly)).toEqual({ groups: 1, envelopes: 1 });
    expect(envelopesToReplace(empty)).toEqual({ groups: 0, envelopes: 0 });
    expect(isEmptyHousehold({ ...empty, tags: [{ id: "t", name: "T", color: "red" }] })).toBe(
      false,
    );
    expect(isEmptyHousehold({ ...empty, payees: [{ id: "p", name: "Market" }] })).toBe(false);
  });
});

describe("replaceEnvelopesQuestion", () => {
  const data = (groups: number, envelopes: number) =>
    ({
      groups: Array.from({ length: groups }, (_, i) => ({ id: `g${i}`, name: "G", position: i })),
      envelopes: Array.from({ length: envelopes }, (_, i) => ({ id: `e${i}` })),
    }) as unknown as BudgetData;

  it("names what goes, or asks nothing when there are no envelopes", () => {
    expect(replaceEnvelopesQuestion(data(2, 6), "restore")).toBe(
      "Restoring this backup deletes this budget’s 2 groups and 6 envelopes, with anything planned in them. Go ahead?",
    );
    expect(replaceEnvelopesQuestion(data(1, 0), "join")).toBe(
      "Joining deletes this budget’s 1 group, with anything planned in them. Go ahead?",
    );
    expect(replaceEnvelopesQuestion(data(0, 0), "join")).toBeNull();
  });
});
