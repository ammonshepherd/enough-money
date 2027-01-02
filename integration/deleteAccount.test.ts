/**
 * Deleting an account (v0.79.0) in the test database, on a throwaway person,
 * through the SQL function the delete-account Edge Function calls. The
 * function itself is only asked to refuse, since a deletion would really
 * email the owner. Needs the service-role key, as the seed does.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../src/models/database.types";
import { DELETE_ACCOUNT_MESSAGES } from "../src/models/deleteAccount";
import { createSupabaseStore } from "../src/models/supabaseStore";
import { signInAs, skipReason, testEnv } from "./testDb";

type Client = SupabaseClient<Database>;

describe.skipIf(!!skipReason || !testEnv.serviceRoleKey)("deleting an account", () => {
  const leaver = {
    email: `leaver-${Date.now()}@enoughmoney.test`,
    password: crypto.randomUUID(),
  };
  let admin: Client;
  let a: Client;
  let leaverClient: Client;
  let leaverId: string;
  let userA: string;
  let own: string;
  let shared: string;

  const remove = (choices: object[]) =>
    admin.rpc("delete_account_data", { p_user_id: leaverId, p_choices: choices as never });

  beforeAll(async () => {
    admin = createClient<Database>(testEnv.url, testEnv.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const made = await admin.auth.admin.createUser({ ...leaver, email_confirm: true });
    leaverId = made.data.user!.id;
    leaverClient = await signInAs(leaver);
    a = await signInAs(testEnv.users.a);
    userA = (await a.auth.getUser()).data.user!.id;
    own = (await leaverClient.rpc("create_budget", { p_name: "Leaver Home" })).data!;
    shared = (await leaverClient.rpc("create_budget", { p_name: "Leaver Cabin" })).data!;
    const invite = await leaverClient.rpc("invite_household_member", {
      p_household_id: shared,
      p_email: testEnv.users.a.email,
    });
    await a.rpc("accept_household_invite", { p_invite_id: invite.data! });
  });

  afterAll(async () => {
    if (!admin) return;
    await admin.from("households").delete().in("id", [own, shared]);
    await admin.auth.admin.deleteUser(leaverId);
  });

  it("is refused to everyone but the service role", async () => {
    const attempt = { p_user_id: leaverId, p_choices: [] };
    for (const client of [a, leaverClient]) {
      expect((await client.rpc("delete_account_data", attempt)).error?.code).toBe("42501");
      expect((await client.rpc("deleted_households_to_purge")).error?.code).toBe("42501");
    }
  });

  it("deletes nothing for a wrong password", async () => {
    const store = createSupabaseStore(testEnv.url, testEnv.anonKey);
    await store.signIn(leaver.email, leaver.password);
    await expect(store.deleteAccount("not the password", [])).rejects.toThrow(/password/i);
    expect(await store.accountGone()).toBe(false);
  });

  it("refuses choices that don't fit the person's budgets", async () => {
    const message = async (choices: object[]) => (await remove(choices)).error?.message;
    const home = { household_id: own, name: "Leaver Home" };
    expect(await message([home])).toBe(DELETE_ACCOUNT_MESSAGES.changed);
    expect(await message([home, { household_id: shared, name: "Cabin" }])).toBe(
      DELETE_ACCOUNT_MESSAGES.name,
    );
    expect(await message([home, { household_id: shared, give_to: crypto.randomUUID() }])).toBe(
      DELETE_ACCOUNT_MESSAGES.notShared,
    );
    expect((await leaverClient.from("households").select("id")).data).toHaveLength(2);
  });

  it("leaves no trace of the person, and a handed-over budget with its new owner", async () => {
    const done = await remove([
      { household_id: own, name: "Leaver Home" },
      { household_id: shared, give_to: userA },
    ]);
    expect(done.error).toBeNull();

    expect((await admin.auth.admin.getUserById(leaverId)).error?.code).toBe("user_not_found");
    expect((await leaverClient.from("households").select("id")).data).toEqual([]);
    expect((await leaverClient.auth.getUser()).error?.code).toBe("user_not_found");

    // Every table the API knows, so one added later is checked too.
    const api = await fetch(`${testEnv.url}/rest/v1/`, {
      headers: {
        apikey: testEnv.serviceRoleKey,
        Authorization: `Bearer ${testEnv.serviceRoleKey}`,
      },
    });
    const { definitions } = (await api.json()) as { definitions: Record<string, unknown> };
    const tables = Object.keys(definitions);
    expect(tables).toContain("household_invites");
    for (const table of tables) {
      for (let from = 0; ; from += 1000) {
        const { data, error } = await admin
          .from(table as "households")
          .select("*")
          .range(from, from + 999);
        expect(error, table).toBeNull();
        const text = JSON.stringify(data);
        for (const trace of [leaverId, leaver.email, own]) {
          expect(text.includes(trace), `${table} holds ${trace}`).toBe(false);
        }
        if (data!.length < 1000) break;
      }
    }

    // Only the deleted budget is listed for the nightly backup to clean up.
    const listed = (await admin.rpc("deleted_households_to_purge")).data!.map(
      (row) => row.household_id,
    );
    expect(listed).toContain(own);
    expect(listed).not.toContain(shared);

    const people = await a.rpc("household_people", { p_household_id: shared });
    expect(people.data!.map((p) => [p.user_id, p.role])).toEqual([[userA, "owner"]]);
    expect((await a.rpc("delete_budget", { p_household_id: shared })).error).toBeNull();
    for (const id of [own, shared]) {
      await admin.rpc("forget_deleted_household", { p_household_id: id });
    }
  });
});
