import { describe, expect, it } from "vitest";
import { createMemoryStore } from "./memoryStore";
import {
  checkInvite,
  cleanInviteEmail,
  INVITE_MESSAGES,
  inviteSentMessage,
  JOIN_MESSAGES,
  MAX_HOUSEHOLD_PEOPLE,
  placesLeft,
  sortMembers,
  type HouseholdPeople,
} from "./household";
import { BAD_EMAIL } from "./signInDetails";

const owner = { userId: "u1", email: "owner@example.com", role: "owner" as const };
const people = (extra: Partial<HouseholdPeople> = {}): HouseholdPeople => ({
  members: [owner],
  invites: [],
  ...extra,
});

describe("cleanInviteEmail", () => {
  it("trims and lowercases", () => {
    expect(cleanInviteEmail("  Sam@Example.COM ")).toBe("sam@example.com");
  });
  it("refuses what is not an email", () => {
    for (const bad of ["", "sam", "sam@", "sam@example", "a b@c.de"]) {
      expect(() => cleanInviteEmail(bad)).toThrow(BAD_EMAIL);
    }
  });
});

describe("checkInvite", () => {
  it("lets the owner invite a new email", () => {
    expect(checkInvite(people(), "u1", "Sam@example.com")).toBe("sam@example.com");
  });

  it("refuses members, invites twice, non-owners and a full household", () => {
    const member = { userId: "u2", email: "Kim@example.com", role: "member" as const };
    const withKim = people({ members: [owner, member] });
    expect(() => checkInvite(withKim, "u1", "kim@example.com")).toThrow(INVITE_MESSAGES.member);
    expect(() => checkInvite(withKim, "u2", "new@example.com")).toThrow(INVITE_MESSAGES.notOwner);
    const invited = people({ invites: [{ id: "i", email: "sam@example.com" }] });
    expect(() => checkInvite(invited, "u1", "SAM@example.com")).toThrow(INVITE_MESSAGES.invited);
    const full = people({
      invites: Array.from({ length: MAX_HOUSEHOLD_PEOPLE - 1 }, (_, n) => ({
        id: `i${n}`,
        email: `p${n}@example.com`,
      })),
    });
    expect(placesLeft(full)).toBe(0);
    expect(() => checkInvite(full, "u1", "one-more@example.com")).toThrow(INVITE_MESSAGES.full);
  });
});

it("sorts the owner first, then by email", () => {
  const a = { userId: "a", email: "b@x.com", role: "member" as const };
  const b = { userId: "b", email: "A@x.com", role: "member" as const };
  expect(sortMembers([a, owner, b]).map((m) => m.userId)).toEqual(["u1", "b", "a"]);
});

it("says whether an email went out", () => {
  expect(inviteSentMessage("sam@example.com", "emailed")).toBe("Invite sent to sam@example.com.");
  expect(inviteSentMessage("sam@example.com", "existingAccount")).toMatch(/no email was sent/);
});

describe("memory store invites", () => {
  it("invites, cancels and counts places like the database", async () => {
    const store = createMemoryStore();
    await store.signIn("owner@example.com", "password123");
    await store.createHousehold("Home");
    const householdId = (await store.load())!.household.id;
    expect(await store.inviteMember(householdId, "Sam@example.com")).toBe("emailed");
    expect(await store.inviteMember(householdId, "taken@example.com")).toBe("existingAccount");
    const { invites } = await store.loadPeople(householdId);
    expect(invites.map((i) => i.email)).toEqual(["sam@example.com", "taken@example.com"]);
    await expect(store.inviteMember(householdId, "sam@example.com")).rejects.toThrow(
      INVITE_MESSAGES.invited,
    );
    await store.cancelInvite(invites[0]!.id);
    expect((await store.loadPeople(householdId)).invites).toHaveLength(1);
  });

  it("joins only from an empty household (envelopes don't count), then can leave", async () => {
    const store = createMemoryStore();
    await store.signIn("Joiner@example.com", "password123");
    await store.createHousehold("Mine");
    const mine = (await store.load())!.household.id;
    // The starter envelopes and an Expected income don't block it (v0.70.0);
    // a tag does.
    await store.setExpectedIncome(mine, "2030-01", 100_000);
    const tag = await store.addTag(mine, { name: "Trip", color: "red" });
    const invite = (await store.incomingInvites())[0]!;
    expect(invite).toMatchObject({ householdName: "The Parkers", invitedBy: "pat@example.com" });
    await expect(store.acceptInvite(invite.id)).rejects.toThrow(JOIN_MESSAGES.notEmpty);

    await store.deleteTag(tag);
    await store.acceptInvite(invite.id);
    const joined = (await store.load())!;
    expect(joined.household.name).toBe("The Parkers");
    const { members } = await store.loadPeople(joined.household.id);
    expect(members.map((m) => [m.email, m.role])).toEqual([
      ["pat@example.com", "owner"],
      ["Joiner@example.com", "member"],
    ]);
    expect(await store.incomingInvites()).toEqual([]);
    await expect(store.inviteMember(joined.household.id, "x@example.com")).rejects.toThrow(
      INVITE_MESSAGES.notOwner,
    );

    await store.leaveHousehold(joined.household.id);
    expect(await store.load()).toBeNull();
  });
});
