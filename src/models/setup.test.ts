import { describe, expect, it } from "vitest";
import { monthPlanView } from "./budgetMath";
import { envelopeStep, groupStep, screenReady, showSetup } from "./setup";
import type { BudgetData } from "./types";

const data = (over: Partial<BudgetData> = {}): BudgetData => ({
  household: { id: "h", name: "Home", setupStep: "setup" },
  accounts: [],
  groups: [],
  envelopes: [],
  envelopeMonths: [],
  monthPlans: [],
  transactions: [],
  incomeRules: [],
  tags: [],
  goals: [],
  payees: [],
  statements: [],
  ...over,
});

const envelope = (id: string, cardAccountId: string | null = null) => ({
  id,
  groupId: "g",
  name: id,
  position: 0,
  cardAccountId,
  due: null,
});

describe("setup", () => {
  it("shows only while a new budget's setup is to do", () => {
    expect(showSetup(data())).toBe(true);
    for (const setupStep of ["assign", "done"] as const) {
      expect(showSetup(data({ household: { id: "h", name: "Home", setupStep } }))).toBe(false);
    }
  });

  it("lets no screen be left empty", () => {
    const none = monthPlanView(null, 0);
    expect(screenReady("income", data(), none)).toBe(false);
    expect(screenReady("income", data(), monthPlanView(0, 0))).toBe(false);
    expect(screenReady("income", data(), monthPlanView(300_000, 0))).toBe(true);

    // A card's payment envelope is not one of the user's envelopes.
    expect(screenReady("envelopes", data({ envelopes: [envelope("c", "card")] }), none)).toBe(
      false,
    );
    expect(screenReady("envelopes", data({ envelopes: [envelope("a")] }), none)).toBe(true);

    // Left to plan used up exactly; over or under is not ready.
    expect(screenReady("plan", data(), monthPlanView(300_000, 299_999))).toBe(false);
    expect(screenReady("plan", data(), monthPlanView(300_000, 300_000))).toBe(true);
    expect(screenReady("plan", data(), monthPlanView(300_000, 300_001))).toBe(false);

    const account = {
      id: "a",
      name: "Card",
      type: "credit_card" as const,
      openingBalance: -5_000,
      openingDate: "2030-01-01",
      onBudget: true,
      closedAt: null as string | null,
      importFormat: null,
    };
    expect(screenReady("accounts", data(), none)).toBe(false);
    // Any kind of account will do.
    expect(screenReady("accounts", data({ accounts: [account] }), none)).toBe(true);
    expect(
      screenReady("accounts", data({ accounts: [{ ...account, closedAt: "2030-02-01" }] }), none),
    ).toBe(false);
  });

  it("moves an envelope within its group, then on into the next group", () => {
    const groups = [
      { id: "m", envelopeIds: ["rent", "phone"] },
      { id: "f", envelopeIds: ["food", "gas"] },
    ];
    expect(envelopeStep(groups, "phone", -1)).toEqual({
      groupId: "m",
      envelopeIds: ["phone", "rent"],
    });
    expect(envelopeStep(groups, "phone", 1)).toEqual({
      groupId: "f",
      envelopeIds: ["phone", "food", "gas"],
    });
    expect(envelopeStep(groups, "food", -1)).toEqual({
      groupId: "m",
      envelopeIds: ["rent", "phone", "food"],
    });
    expect(envelopeStep(groups, "rent", -1)).toBeNull();
    expect(envelopeStep(groups, "gas", 1)).toBeNull();
  });

  it("moves a group up or down", () => {
    expect(groupStep(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(groupStep(["a", "b", "c"], "c", 1)).toBeNull();
  });
});
