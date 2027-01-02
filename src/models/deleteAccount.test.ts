import { describe, expect, it } from "vitest";
import {
  backupsGoneBy,
  budgetChoices,
  DELETE,
  DELETE_ACCOUNT_MESSAGES,
  forgetPerson,
  startingPlan,
  type AccountBudget,
} from "./deleteAccount";
import { createMemoryStore } from "./memoryStore";

const kim = { userId: "kim", email: "kim@example.com", role: "member" as const };
const mine: AccountBudget = { id: "h1", name: "Home", role: "owner", others: [] };
const shared: AccountBudget = { id: "h2", name: "Cabin", role: "owner", others: [kim] };
const joined: AccountBudget = {
  id: "h3",
  name: "The Parkers",
  role: "member",
  others: [{ ...kim, role: "owner" }],
};

describe("budgetChoices", () => {
  it("waits for a choice and every name", () => {
    const all = [mine, shared, joined];
    expect(startingPlan(shared).fate).toBeNull();
    expect(budgetChoices(all, {})).toBeNull();
    const home = { fate: DELETE, typed: " Home " };
    expect(budgetChoices(all, { h1: home })).toBeNull();
    expect(budgetChoices(all, { h1: home, h2: { fate: DELETE, typed: "cabin" } })).toBeNull();
    expect(budgetChoices(all, { h1: home, h2: { fate: DELETE, typed: "Cabin" } })).toEqual([
      { householdId: "h1", name: "Home" },
      { householdId: "h2", name: "Cabin" },
    ]);
    // Given away, its name needs no typing.
    expect(budgetChoices(all, { h1: home, h2: { fate: "kim", typed: "" } })).toEqual([
      { householdId: "h1", name: "Home" },
      { householdId: "h2", giveTo: "kim" },
    ]);
  });

  it("has nothing to choose without a budget of one's own", () => {
    expect(budgetChoices([], {})).toEqual([]);
    expect(budgetChoices([joined], {})).toEqual([]);
  });
});

it("says by when the backup copies are gone", () => {
  expect(backupsGoneBy(new Date(2027, 0, 2, 23))).toBe("Feb 2, 2027");
});

it("removes a person's keys from the device, and nobody else's", () => {
  const values = new Map([
    ["em.theme.u1", "dark"],
    ["em.planDraft.u1.h1.2027-01", "{}"],
    ["em.theme.device", "dark"],
    ["em.theme.u2", "light"],
    ["other.u1", "x"],
  ]);
  forgetPerson(
    {
      get length() {
        return values.size;
      },
      key: (index) => [...values.keys()][index] ?? null,
      removeItem: (key) => void values.delete(key),
    },
    "u1",
  );
  expect([...values.keys()]).toEqual(["em.theme.u2", "other.u1"]);
});

describe("memory store deleteAccount", () => {
  const PASSWORD = "password123";

  async function withBudgets() {
    const store = createMemoryStore();
    await store.signIn("joiner@example.com", PASSWORD);
    const own = await store.createBudget({ name: "Mine" });
    const parkers = await store.acceptInvite((await store.incomingInvites())[0]!.id);
    const ours = await store.createBudget({ name: "Ours", peopleOf: parkers });
    const pat = (await store.loadPeople(ours)).members.find((m) => m.role === "member")!.userId;
    return { store, own, parkers, ours, pat };
  }

  it("refuses a wrong password, name, person or set of budgets, changing nothing", async () => {
    const { store, own, parkers, ours, pat } = await withBudgets();
    const good = [
      { householdId: own, name: "Mine" },
      { householdId: ours, giveTo: pat },
    ];
    await expect(store.deleteAccount("nope", good)).rejects.toThrow(/password/i);
    const refused = (choices: Parameters<typeof store.deleteAccount>[1], message: string) =>
      expect(store.deleteAccount(PASSWORD, choices)).rejects.toThrow(message);
    await refused([{ householdId: own, name: "mine" }, good[1]!], DELETE_ACCOUNT_MESSAGES.name);
    await refused(
      [good[0]!, { householdId: ours, giveTo: "stranger" }],
      DELETE_ACCOUNT_MESSAGES.notShared,
    );
    await refused([good[0]!], DELETE_ACCOUNT_MESSAGES.changed);
    await refused([good[0]!, good[0]!], DELETE_ACCOUNT_MESSAGES.changed);
    await refused(
      [...good, { householdId: parkers, name: "The Parkers" }],
      DELETE_ACCOUNT_MESSAGES.changed,
    );
    expect(await store.listBudgets()).toHaveLength(3);
  });

  it("deletes the person and signs them out", async () => {
    const { store, own, ours, pat } = await withBudgets();
    let ended = false;
    store.onSessionChange((session, signedOut) => (ended = session === null && signedOut));
    await store.deleteAccount(PASSWORD, [
      { householdId: own, name: "Mine" },
      { householdId: ours, giveTo: pat },
    ]);
    expect(ended).toBe(true);
    expect(await store.getSession()).toBeNull();
  });
});
