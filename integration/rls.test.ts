/**
 * Row Level Security: each test user sees and changes only their own
 * household. Signed in with the publishable key, exactly as the app is.
 *
 * Every household table is checked, and every SQL function that writes is
 * called by the other household with this household's ids. Before the
 * attacks each side adds a row to the tables the seed leaves empty (a tag on
 * a transaction, a goal, a statement, an invite, an income rule, a month plan), and at the
 * end its whole household must read exactly as it did before.
 */
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../src/models/database.types";
import { HOUSEHOLD_A, HOUSEHOLD_B } from "../scripts/seed-test-db";
import { signInAs, skipReason, testEnv } from "./testDb";

type Client = SupabaseClient<Database>;

/** Every table holding a household's data, each with a household_id column. */
const HOUSEHOLD_TABLES = [
  "accounts",
  "transactions",
  "categories",
  "category_groups",
  "category_months",
  "transaction_allocations",
  "income_rules",
  "household_members",
  "tags",
  "transaction_tags",
  "envelope_goals",
  "payees",
  "month_plans",
  "household_invites",
  "account_statements",
] as const;
type HouseholdTable = (typeof HOUSEHOLD_TABLES)[number];

/** A month far from the seeded ones, for the month plan this test adds. */
const EXTRA_MONTH = "2030-01";

interface Side {
  db: Client;
  userId: string;
  householdId: string;
  accountId: string;
  /** An envelope that is not a card's payment envelope (goals refuse those). */
  envelopeId: string;
  groupId: string;
  transactionIds: [string, string];
  payeeIds: [string, string];
  tagId: string;
  goalId: string;
  statementId: string;
  inviteId: string;
}

/** Fails with the step's name when a write in the setup is refused. */
function must<T>(result: { data: T; error: PostgrestError | null }, step: string): NonNullable<T> {
  if (result.error || result.data === null) {
    throw new Error(`${step}: ${result.error?.message ?? "no data"}`);
  }
  return result.data as NonNullable<T>;
}

/** Reads a side's ids and adds the rows the seed leaves out. */
async function prepare(
  db: Client,
  householdName: string,
  accountName: string,
  tag: string,
): Promise<Side> {
  const household = must(await db.from("households").select("id, name").single(), "household");
  expect(household.name).toBe(householdName);
  const user = await db.auth.getUser();
  const account = must(
    await db
      .from("accounts")
      .select("id, opening_balance, opening_date")
      // By name: the other test files may have added accounts first.
      .eq("name", accountName)
      .single(),
    "checking account",
  );
  const envelope = must(
    await db
      .from("categories")
      .select("id, group_id")
      .is("card_account_id", null)
      .order("name")
      .limit(1)
      .single(),
    "envelope",
  );
  const transactions = must(
    await db.from("transactions").select("id").eq("account_id", account.id).order("id").limit(2),
    "transactions",
  );
  const payees = must(await db.from("payees").select("id").order("name").limit(2), "payees");
  expect(transactions).toHaveLength(2);
  expect(payees).toHaveLength(2);

  const tagId = must(
    await db
      .from("tags")
      .insert({ household_id: household.id, name: `RLS ${tag}`, color: "teal" })
      .select("id")
      .single(),
    "add tag",
  ).id;
  must(
    await db.rpc("tag_transactions", { p_ids: [transactions[0]!.id], p_on: true, p_tag_id: tagId }),
    "tag a transaction",
  );
  const goalId = must(
    await db
      .from("envelope_goals")
      .insert({
        household_id: household.id,
        category_id: envelope.id,
        amount: 10_000,
        goal_date: `${EXTRA_MONTH}-01`,
      })
      .select("id")
      .single(),
    "add goal",
  ).id;
  // A statement ending the day the account opened, before any transaction
  // is reconciled, matches the opening balance.
  const statementId = must(
    await db.rpc("finish_statement", {
      p_account_id: account.id,
      p_end_date: account.opening_date,
      p_balance: account.opening_balance,
      p_ids: [],
    }),
    "finish statement",
  );
  const inviteId = must(
    await db.rpc("invite_household_member", {
      p_household_id: household.id,
      p_email: `rls-${tag.toLowerCase()}@example.test`,
    }),
    "invite",
  );
  must(
    await db
      .from("income_rules")
      .insert({ household_id: household.id, pattern: `rls ${tag}` })
      .select("id"),
    "add income rule",
  );
  must(
    await db
      .from("month_plans")
      .insert({ household_id: household.id, month: EXTRA_MONTH, expected_income: 100_000 })
      .select("month"),
    "add month plan",
  );

  return {
    db,
    userId: user.data.user!.id,
    householdId: household.id,
    accountId: account.id,
    envelopeId: envelope.id,
    groupId: envelope.group_id,
    transactionIds: [transactions[0]!.id, transactions[1]!.id],
    payeeIds: [payees[0]!.id, payees[1]!.id],
    tagId,
    goalId,
    statementId,
    inviteId,
  };
}

/** Takes away what `prepare` added, so later test files see the seed. */
async function tidy(side: Side | undefined) {
  if (!side) return;
  const { db } = side;
  await db.rpc("undo_statement", { p_id: side.statementId });
  await db.rpc("cancel_household_invite", { p_invite_id: side.inviteId });
  await db.from("envelope_goals").delete().eq("id", side.goalId);
  await db.from("tags").delete().eq("id", side.tagId);
  await db.from("month_plans").delete().eq("month", EXTRA_MONTH);
  await db.from("income_rules").delete().like("pattern", "rls %");
}

/** Every row of every household table, as its owner reads it. */
async function snapshot(side: Side): Promise<Record<HouseholdTable, unknown[]>> {
  const out = {} as Record<HouseholdTable, unknown[]>;
  for (const table of HOUSEHOLD_TABLES) {
    const { data, error } = await side.db.from(table).select("*");
    expect(error, table).toBeNull();
    const rows = (data ?? []).map((row) => JSON.stringify(row)).sort();
    out[table] = rows;
  }
  return out;
}

/**
 * A call into the other household is refused: an error, or nothing done
 * (no rows counted, nothing returned). Whether anything changed anyway is
 * checked at the end against the owner's snapshot.
 */
function expectRefused(name: string, result: { data: unknown; error: PostgrestError | null }) {
  if (result.error) return;
  expect([0, null, false, undefined], `${name} returned ${JSON.stringify(result.data)}`).toContain(
    Array.isArray(result.data) && result.data.length === 0 ? 0 : result.data,
  );
}

describe.skipIf(!!skipReason)("Row Level Security between test households", () => {
  let a: Side;
  let b: Side;
  const before = new Map<string, Record<HouseholdTable, unknown[]>>();

  beforeAll(async () => {
    a = await prepare(await signInAs(testEnv.users.a), HOUSEHOLD_A, "Test Checking", "A");
    b = await prepare(await signInAs(testEnv.users.b), HOUSEHOLD_B, "B Checking", "B");
    before.set("A", await snapshot(a));
    before.set("B", await snapshot(b));
  });

  afterAll(async () => {
    await tidy(a);
    await tidy(b);
  });

  // Each direction: "me" tries to read and change "them".
  for (const [meName, themName] of [
    ["A", "B"],
    ["B", "A"],
  ] as const) {
    const pick = () => (meName === "A" ? { me: a, them: b } : { me: b, them: a });

    describe(`user ${meName}`, () => {
      it("reads only its own household's rows in every table", async () => {
        const { me } = pick();
        for (const table of HOUSEHOLD_TABLES) {
          const { data, error } = await me.db.from(table).select("household_id");
          expect(error, table).toBeNull();
          expect(data!.length, table).toBeGreaterThan(0);
          expect(
            data!.every((row) => row.household_id === me.householdId),
            table,
          ).toBe(true);
        }
      });

      it(`gets no rows from household ${themName}`, async () => {
        const { me, them } = pick();
        for (const table of HOUSEHOLD_TABLES) {
          const { data, error } = await me.db
            .from(table)
            .select("household_id")
            .eq("household_id", them.householdId);
          expect(error, table).toBeNull();
          expect(data, table).toEqual([]);
        }
        const { data } = await me.db.from("households").select("id").eq("id", them.householdId);
        expect(data).toEqual([]);
        const byId: [string, string][] = [
          ["accounts", them.accountId],
          ["tags", them.tagId],
          ["envelope_goals", them.goalId],
          ["payees", them.payeeIds[0]],
          ["account_statements", them.statementId],
          ["household_invites", them.inviteId],
        ];
        for (const [table, id] of byId) {
          const row = await me.db
            .from(table as "accounts")
            .select("id")
            .eq("id", id);
          expect(row.data, table).toEqual([]);
        }
        // Reading through the SQL functions leaks nothing either.
        const backup = await me.db.rpc("export_backup", { p_household_id: them.householdId });
        if (!backup.error) expect(JSON.stringify(backup.data)).not.toContain(them.accountId);
      });

      it(`cannot add rows to household ${themName}`, async () => {
        const { me, them } = pick();
        const h = them.householdId;
        const inserts: [string, PromiseLike<{ error: PostgrestError | null }>][] = [
          [
            "accounts",
            me.db.from("accounts").insert({
              household_id: h,
              name: "Intruder",
              type: "checking",
              opening_balance: 0,
              opening_date: "2026-01-01",
            }),
          ],
          [
            "category_groups",
            me.db
              .from("category_groups")
              .insert({ household_id: h, name: "Intruder", position: 9 }),
          ],
          [
            "categories",
            me.db.from("categories").insert({
              household_id: h,
              group_id: them.groupId,
              name: "Intruder",
              position: 9,
            }),
          ],
          [
            "category_months",
            me.db
              .from("category_months")
              .insert({ household_id: h, category_id: them.envelopeId, month: "2030-02" }),
          ],
          ["income_rules", me.db.from("income_rules").insert({ household_id: h, pattern: "x" })],
          ["tags", me.db.from("tags").insert({ household_id: h, name: "Intruder" })],
          [
            "transaction_tags",
            me.db.from("transaction_tags").insert({
              household_id: h,
              tag_id: them.tagId,
              transaction_id: them.transactionIds[1],
            }),
          ],
          [
            "envelope_goals",
            me.db.from("envelope_goals").insert({
              household_id: h,
              category_id: them.envelopeId,
              amount: 100,
              goal_date: "2030-06-01",
            }),
          ],
          ["payees", me.db.from("payees").insert({ household_id: h, name: "Intruder" })],
          [
            "month_plans",
            me.db
              .from("month_plans")
              .insert({ household_id: h, month: "2030-03", expected_income: 1 }),
          ],
          [
            "household_invites",
            me.db.from("household_invites").insert({ household_id: h, email: "intruder@x.test" }),
          ],
          [
            "account_statements",
            me.db.from("account_statements").insert({
              household_id: h,
              account_id: them.accountId,
              end_date: "2030-01-01",
              balance: 0,
            }),
          ],
          [
            "household_members",
            me.db
              .from("household_members")
              .insert({ household_id: h, user_id: me.userId, role: "member" }),
          ],
        ];
        for (const [table, insert] of inserts) {
          const { error } = await insert;
          expect(error?.code, table).toBe("42501");
        }

        // The app's SQL functions refuse too.
        const tx = await me.db.rpc("save_transaction", {
          p_id: null as unknown as string,
          p_account_id: them.accountId,
          p_date: "2026-01-01",
          p_amount: -100,
          p_payee: "Intruder",
          p_memo: "",
          p_is_transfer: false,
          p_is_income: false,
          p_allocations: [],
        });
        expect(tx.error?.message).toMatch(/Account not found/);
        const assign = await me.db.rpc("adjust_category_month", {
          p_category_id: them.envelopeId,
          p_month: "2026-01",
          p_assigned_delta: 100,
          p_released_delta: 0,
        });
        expect(assign.error?.message).toMatch(/Envelope not found/);

        const calls: [string, PromiseLike<{ data: unknown; error: PostgrestError | null }>][] = [
          [
            "save_transfer",
            me.db.rpc("save_transfer", {
              p_transfer_id: null as unknown as string,
              p_legs: [
                { id: null, account_id: me.accountId, date: "2030-01-02", amount: -100 },
                { id: null, account_id: them.accountId, date: "2030-01-02", amount: 100 },
              ],
            }),
          ],
          [
            "import_transactions",
            me.db.rpc("import_transactions", {
              p_account_id: them.accountId,
              p_format: {},
              p_rows: [{ date: "2030-01-02", amount: -100, payee: "Intruder", import_key: "rls" }],
            }),
          ],
          [
            "import_envelope_plan",
            me.db.rpc("import_envelope_plan", {
              p_household_id: h,
              p_month: "2030-04",
              p_rows: [{ group: "Intruder", envelope: "Intruder", planned: 100 }],
            }),
          ],
          [
            "move_between_envelopes",
            me.db.rpc("move_between_envelopes", {
              p_from_category_id: them.envelopeId,
              p_to_category_id: me.envelopeId,
              p_month: "2026-01",
              p_amount: 100,
            }),
          ],
          [
            "finish_statement",
            me.db.rpc("finish_statement", {
              p_account_id: them.accountId,
              p_end_date: "2030-01-01",
              p_balance: 0,
              p_ids: [],
            }),
          ],
          [
            "restore_backup",
            me.db.rpc("restore_backup", { p_household_id: h, p_backup: { format: "x" } }),
          ],
          [
            "invite_household_member",
            me.db.rpc("invite_household_member", {
              p_household_id: h,
              p_email: "intruder@example.test",
            }),
          ],
        ];
        for (const [name, call] of calls) expectRefused(name, await call);
      });

      it(`cannot change or delete rows in household ${themName}`, async () => {
        const { me, them } = pick();
        // RLS hides the rows, so updates and deletes match nothing.
        const updates: [string, PromiseLike<{ data: unknown; error: PostgrestError | null }>][] = [
          [
            "accounts",
            me.db.from("accounts").update({ name: "Hacked" }).eq("id", them.accountId).select(),
          ],
          [
            "households",
            me.db.from("households").update({ name: "Hacked" }).eq("id", them.householdId).select(),
          ],
          [
            "categories",
            me.db.from("categories").update({ name: "Hacked" }).eq("id", them.envelopeId).select(),
          ],
          ["tags", me.db.from("tags").update({ name: "Hacked" }).eq("id", them.tagId).select()],
          [
            "payees",
            me.db.from("payees").update({ name: "Hacked" }).eq("id", them.payeeIds[0]).select(),
          ],
          [
            "envelope_goals",
            me.db.from("envelope_goals").update({ amount: 1 }).eq("id", them.goalId).select(),
          ],
          [
            "month_plans",
            me.db
              .from("month_plans")
              .update({ expected_income: 1 })
              .eq("household_id", them.householdId)
              .select(),
          ],
          [
            "account_statements",
            me.db
              .from("account_statements")
              .update({ balance: 1 })
              .eq("id", them.statementId)
              .select(),
          ],
          [
            "delete transactions",
            me.db.from("transactions").delete().eq("id", them.transactionIds[0]).select(),
          ],
          [
            "delete transaction_tags",
            me.db.from("transaction_tags").delete().eq("household_id", them.householdId).select(),
          ],
          [
            "delete household_invites",
            me.db.from("household_invites").delete().eq("id", them.inviteId).select(),
          ],
          [
            "delete household_members",
            me.db.from("household_members").delete().eq("household_id", them.householdId).select(),
          ],
        ];
        for (const [name, update] of updates) {
          const { data, error } = await update;
          // Hidden rows match nothing; a table with no such grant refuses outright.
          if (error) expect(error.code, name).toBe("42501");
          else expect(data, name).toEqual([]);
        }

        const ids = [...them.transactionIds];
        // Security definer, so it checks membership itself: refused as not
        // found, before its other rules (only during setup, not in use).
        const removed = await me.db.rpc("remove_setup_account", { p_account_id: them.accountId });
        expect(removed.error?.message).toMatch(/Account not found/);

        const calls: [string, PromiseLike<{ data: unknown; error: PostgrestError | null }>][] = [
          ["set_reconciled", me.db.rpc("set_reconciled", { p_ids: ids, p_reconciled: true })],
          ["mark_income", me.db.rpc("mark_income", { p_ids: ids })],
          [
            "tag_transactions (own tag)",
            me.db.rpc("tag_transactions", { p_ids: ids, p_on: true, p_tag_id: me.tagId }),
          ],
          [
            "tag_transactions (their tag)",
            me.db.rpc("tag_transactions", { p_ids: ids, p_on: false, p_tag_id: them.tagId }),
          ],
          ["delete_transaction", me.db.rpc("delete_transaction", { p_id: ids[0]! })],
          ["delete_transactions", me.db.rpc("delete_transactions", { p_ids: ids })],
          [
            "move_transactions",
            me.db.rpc("move_transactions", { p_ids: ids, p_account_id: me.accountId }),
          ],
          [
            "redate_transactions",
            me.db.rpc("redate_transactions", { p_ids: ids, p_date: "2030-01-02" }),
          ],
          [
            "set_transactions_envelope",
            me.db.rpc("set_transactions_envelope", { p_ids: ids, p_envelope_id: me.envelopeId }),
          ],
          [
            "set_transactions_payee",
            me.db.rpc("set_transactions_payee", { p_ids: ids, p_payee: "Hacked" }),
          ],
          ["merge_transactions", me.db.rpc("merge_transactions", { p_ids: ids })],
          ["undo_statement", me.db.rpc("undo_statement", { p_id: them.statementId })],
          ["rename_payee", me.db.rpc("rename_payee", { p_id: them.payeeIds[0], p_name: "Hacked" })],
          [
            "merge_payees (theirs)",
            me.db.rpc("merge_payees", { p_ids: [...them.payeeIds], p_name: "Hacked" }),
          ],
          [
            "reorder_category_groups",
            me.db.rpc("reorder_category_groups", {
              p_household_id: them.householdId,
              p_group_ids: [them.groupId],
            }),
          ],
          [
            "reorder_categories",
            me.db.rpc("reorder_categories", {
              p_group_id: them.groupId,
              p_category_ids: [them.envelopeId],
            }),
          ],
          [
            "cancel_household_invite",
            me.db.rpc("cancel_household_invite", { p_invite_id: them.inviteId }),
          ],
          [
            "remove_household_member",
            me.db.rpc("remove_household_member", {
              p_household_id: them.householdId,
              p_user_id: them.userId,
            }),
          ],
          ["leave_household", me.db.rpc("leave_household", { p_household_id: them.householdId })],
          ["delete_budget", me.db.rpc("delete_budget", { p_household_id: them.householdId })],
          [
            "create_budget (their people)",
            me.db.rpc("create_budget", { p_name: "Mine", p_people_of: them.householdId }),
          ],
          [
            "move_between_envelopes (out of theirs)",
            me.db.rpc("move_between_envelopes", {
              p_from_category_id: them.envelopeId,
              p_to_category_id: me.envelopeId,
              p_month: EXTRA_MONTH,
              p_amount: 1,
            }),
          ],
        ];
        for (const [name, call] of calls) expectRefused(name, await call);
      });

      it("cannot run the nightly backup's export of every household", async () => {
        const { data, error } = await pick().me.db.rpc("nightly_backup_export", {
          p_secret: "a guess",
        });
        expect(data).toBeNull();
        expect(error?.code).toBe("42501"); // no permission, whatever the password
      });

      it(`leaves household ${themName} exactly as it was`, async () => {
        const { them } = pick();
        const now = await snapshot(them);
        const was = before.get(themName)!;
        for (const table of HOUSEHOLD_TABLES) expect(now[table], table).toEqual(was[table]);
        const own = await them.db.from("households").select("name").single();
        expect(own.data!.name).toBe(themName === "A" ? HOUSEHOLD_A : HOUSEHOLD_B);
      });
    });
  }
});

if (skipReason) console.warn(`Integration tests skipped: ${skipReason}`);
