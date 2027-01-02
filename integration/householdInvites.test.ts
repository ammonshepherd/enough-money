/**
 * Household invites (v0.60.0) in the test database, through the same SQL
 * functions the invite-household-member Edge Function and the app call
 * (the function itself, which sends email, is not called). User A owns
 * Test Household A; B joins it next to their own (v0.77.0), then leaves.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../src/models/database.types";
import { createSupabaseStore } from "../src/models/supabaseStore";
import { INVITE_MESSAGES, MAX_HOUSEHOLD_PEOPLE } from "../src/models/household";
import { signInAs, skipReason, testEnv } from "./testDb";

type Client = SupabaseClient<Database>;

describe.skipIf(!!skipReason)("household invites", () => {
  let a: Client;
  let b: Client;
  let householdA: string;
  let householdB: string;

  const invite = (email: string) =>
    a.rpc("invite_household_member", { p_household_id: householdA, p_email: email });

  beforeAll(async () => {
    a = await signInAs(testEnv.users.a);
    b = await signInAs(testEnv.users.b);
    householdA = (await a.from("households").select("id").single()).data!.id;
    householdB = (await b.from("households").select("id").single()).data!.id;
  });

  afterAll(async () => {
    if (!a) return;
    const { data } = await a.from("household_invites").select("id");
    for (const row of data ?? []) await a.rpc("cancel_household_invite", { p_invite_id: row.id });
  });

  it("lets the owner invite B, whom B sees and A's other side cannot", async () => {
    const recorded = await invite(`  ${testEnv.users.b.email.toUpperCase()} `);
    expect(recorded.error).toBeNull();
    const inviteId = recorded.data!;

    const listed = await a.from("household_invites").select("email");
    expect(listed.data).toEqual([{ email: testEnv.users.b.email.toLowerCase() }]);
    expect((await invite(testEnv.users.b.email)).error?.message).toBe("They are already invited");
    expect((await invite(testEnv.users.a.email)).error?.message).toBe(INVITE_MESSAGES.member);

    // B: sees the invite to them, not A's table, people or invites.
    expect((await b.from("household_invites").select("id")).data).toEqual([]);
    const incoming = await b.rpc("my_household_invites");
    expect(incoming.data?.map((i) => [i.id, i.invited_by_email])).toEqual([
      [inviteId, testEnv.users.a.email.toLowerCase()],
    ]);
    expect((await b.rpc("household_people", { p_household_id: householdA })).error?.code).toBe(
      "42501",
    );
    expect((await b.rpc("cancel_household_invite", { p_invite_id: inviteId })).error?.code).toBe(
      "P0002",
    );
    expect(
      (await b.rpc("invite_household_member", { p_household_id: householdA, p_email: "x@y.test" }))
        .error?.code,
    ).toBe("42501");

    // B joins next to their own budget, sees both, and can't do the owner's jobs.
    const joined = await b.rpc("accept_household_invite", { p_invite_id: inviteId });
    expect([joined.error, joined.data]).toEqual([null, householdA]);
    try {
      const both = await b.from("households").select("id");
      expect(both.data!.map((h) => h.id).sort()).toEqual([householdA, householdB].sort());
      expect((await b.rpc("delete_budget", { p_household_id: householdA })).error?.code).toBe(
        "42501",
      );
      // A new budget of B's with A's people: A is in it, as a member.
      const ours = await b.rpc("create_budget", { p_name: "Ours", p_people_of: householdA });
      expect(ours.error).toBeNull();
      const people = await a.rpc("household_people", { p_household_id: ours.data! });
      expect(people.data!.map((p) => p.role).sort()).toEqual(["member", "owner"]);
      expect((await a.rpc("delete_budget", { p_household_id: ours.data! })).error?.code).toBe(
        "42501",
      );
      expect((await b.rpc("delete_budget", { p_household_id: ours.data! })).error).toBeNull();
    } finally {
      await b.rpc("leave_household", { p_household_id: householdA });
    }
    expect((await b.from("households").select("id").single()).data!.id).toBe(householdB);
    expect((await a.from("household_members").select("user_id")).data).toHaveLength(1);

    // Invited again, B says no; the invite is gone for A too.
    const again = (await invite(testEnv.users.b.email)).data!;
    expect((await b.rpc("decline_household_invite", { p_invite_id: again })).error).toBeNull();
    expect((await a.from("household_invites").select("id")).data).toEqual([]);
  });

  it(`counts invites toward the ${MAX_HOUSEHOLD_PEOPLE}-person limit`, async () => {
    for (let n = 1; n < MAX_HOUSEHOLD_PEOPLE; n++) {
      expect((await invite(`limit-${n}@example.test`)).error).toBeNull();
    }
    const over = await invite("limit-over@example.test");
    expect(over.error?.code).toBe("23514");
    const { data } = await a
      .from("household_invites")
      .select("id")
      .eq("email", "limit-1@example.test");
    expect((await a.rpc("cancel_household_invite", { p_invite_id: data![0].id })).error).toBeNull();
    expect((await invite("limit-over@example.test")).error).toBeNull();
  });

  it("lists A's people through the store", async () => {
    const store = createSupabaseStore(testEnv.url, testEnv.anonKey);
    await store.signIn(testEnv.users.a.email, testEnv.users.a.password);
    const people = await store.loadPeople(householdA);
    expect(people.members).toEqual([
      expect.objectContaining({ email: testEnv.users.a.email.toLowerCase(), role: "owner" }),
    ]);
    expect(people.invites.length).toBeGreaterThan(0);
    expect(await store.incomingInvites()).toEqual([]);
  });
});
