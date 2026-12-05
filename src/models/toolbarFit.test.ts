import { describe, expect, it } from "vitest";
import { fittingCount } from "./toolbarFit";

describe("fittingCount", () => {
  it("shows every button when they all fit, with no More", () => {
    expect(fittingCount([50, 60, 70], 40, 10, 300)).toBe(3);
    // Exactly full still fits.
    expect(fittingCount([50, 60, 70], 40, 10, 200)).toBe(3);
  });

  it("leaves room for More when some do not fit", () => {
    // All three need 200; two plus More need 50 + 10 + 60 + 10 + 40 = 170.
    expect(fittingCount([50, 60, 70], 40, 10, 199)).toBe(2);
    expect(fittingCount([50, 60, 70], 40, 10, 170)).toBe(2);
    // One plus More: 50 + 10 + 40 = 100.
    expect(fittingCount([50, 60, 70], 40, 10, 169)).toBe(1);
    expect(fittingCount([50, 60, 70], 40, 10, 100)).toBe(1);
  });

  it("puts everything under More when not even one fits beside it", () => {
    expect(fittingCount([50, 60, 70], 40, 10, 99)).toBe(0);
    expect(fittingCount([50], 40, 10, 0)).toBe(0);
  });

  it("handles no buttons, and a line not laid out yet (all zero)", () => {
    expect(fittingCount([], 40, 10, 100)).toBe(0);
    expect(fittingCount([0, 0, 0], 0, 0, 0)).toBe(3);
  });
});
