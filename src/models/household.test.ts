import { describe, expect, it } from "vitest";
import { createMemoryStore } from "./memoryStore";
import {
  BUDGET_MESSAGES,
  checkInvite,
  cleanInviteEmail,
  INVITE_MESSAGES,
  inviteSentMessage,
  MAX_BUDGETS,
  MAX_HOUSEHOLD_PEOPLE,
  placesLeft,
  sharedText,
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
    await store.createBudget({ name: "Home" });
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

  it("joins next to the user's own budget, then can leave", async () => {
    const store = createMemoryStore();
    await store.signIn("Joiner@example.com", "password123");
    const mine = await store.createBudget({ name: "Mine" });
    await store.addTag(mine, { name: "Trip", color: "red" });
    const invite = (await store.incomingInvites())[0]!;
    expect(invite).toMatchObject({ householdName: "The Parkers", invitedBy: "pat@example.com" });

    const joined = await store.acceptInvite(invite.id);
    expect(await store.listBudgets()).toEqual([
      { id: joined, name: "The Parkers", role: "member", people: 2 },
      { id: mine, name: "Mine", role: "owner", people: 1 },
    ]);
    const { members } = await store.loadPeople(joined);
    expect(members.map((m) => [m.email, m.role])).toEqual([
      ["pat@example.com", "owner"],
      ["Joiner@example.com", "member"],
    ]);
    expect(await store.incomingInvites()).toEqual([]);
    await expect(store.inviteMember(joined, "x@example.com")).rejects.toThrow(
      INVITE_MESSAGES.notOwner,
    );
    await expect(store.deleteBudget(joined)).rejects.toThrow(BUDGET_MESSAGES.notOwner);

    await store.leaveHousehold(joined);
    expect(await store.load(joined)).toBeNull();
    expect((await store.load())!.household.id).toBe(mine);
    expect((await store.load())!.tags).toHaveLength(1);
  });

  it(`stops at ${MAX_BUDGETS} budgets, joined ones counting`, async () => {
    const store = createMemoryStore();
    await store.signIn("joiner@example.com", "password123");
    for (let n = 1; n <= MAX_BUDGETS; n++) await store.createBudget({ name: `Budget ${n}` });
    await expect(store.createBudget({ name: "One more" })).rejects.toThrow(BUDGET_MESSAGES.tooMany);
    const invite = (await store.incomingInvites())[0]!;
    await expect(store.acceptInvite(invite.id)).rejects.toThrow(BUDGET_MESSAGES.tooMany);
    expect(await store.incomingInvites()).toHaveLength(1);
  });

  it("brings the other people along, as members", async () => {
    const store = createMemoryStore();
    await store.signIn("joiner@example.com", "password123");
    const shared = await store.acceptInvite((await store.incomingInvites())[0]!.id);
    const mine = await store.createBudget({ name: "Ours", peopleOf: shared });
    expect((await store.loadPeople(mine)).members.map((m) => [m.email, m.role])).toEqual([
      ["joiner@example.com", "owner"],
      ["pat@example.com", "member"],
    ]);
    await expect(store.createBudget({ name: "X", peopleOf: "someone-else" })).rejects.toThrow(
      BUDGET_MESSAGES.notMember,
    );
  });
});

it("says who a budget is shared with, the user left out", () => {
  expect([1, 2, 4].map(sharedText)).toEqual([
    "Only you",
    "Shared with 1 person",
    "Shared with 3 people",
  ]);
});
