import { describe, expect, it } from "vitest";
import { currentBudgetKey, loadCurrentBudget, saveCurrentBudget } from "./currentBudget";

describe("the open budget on this device", () => {
  it("is remembered per user", () => {
    const items = new Map<string, string>();
    const storage = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    };
    expect(loadCurrentBudget(storage, "u1")).toBeNull();
    saveCurrentBudget(storage, "u1", "h1");
    saveCurrentBudget(storage, "u2", "h2");
    expect(items.get(currentBudgetKey("u1"))).toBe("h1");
    expect(loadCurrentBudget(storage, "u1")).toBe("h1");
    expect(loadCurrentBudget(storage, "u2")).toBe("h2");
  });

  it("keeps working when storage is unavailable", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(loadCurrentBudget(blocked, "u1")).toBeNull();
    expect(() => saveCurrentBudget(blocked, "u1", "h1")).not.toThrow();
    expect(loadCurrentBudget(null, "u1")).toBeNull();
  });
});
