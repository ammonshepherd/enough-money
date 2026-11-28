// public/theme-boot.js is a plain script, so it runs here with stand-ins for
// the browser objects it uses.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const code = readFileSync(new URL("../public/theme-boot.js", import.meta.url), "utf8");

function storage(entries: Record<string, string>) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
  };
}

function boot(entries: Record<string, string>) {
  const store = storage(entries);
  const attributes = new Map<string, string>();
  const document = {
    documentElement: {
      setAttribute: (k: string, v: string) => attributes.set(k, v),
      style: { setProperty: () => {} },
    },
  };
  const matchMedia = () => ({ matches: false });
  new Function("localStorage", "document", "matchMedia", code)(store, document, matchMedia);
  return { keys: Object.fromEntries(store.map), theme: attributes.get("data-theme") };
}

describe("theme-boot.js", () => {
  it("moves the keys kept before v0.59.0 from bb. to em.", () => {
    const { keys, theme } = boot({
      "bb.theme.device": "dark",
      "bb.budget.compactRows.u1": "1",
      "other.key": "x",
    });
    expect(keys).toEqual({
      "em.theme.device": "dark",
      "em.budget.compactRows.u1": "1",
      "other.key": "x",
    });
    expect(theme).toBe("dark");
  });

  it("keeps an em. key that is already there", () => {
    const { keys } = boot({ "bb.theme.device": "dark", "em.theme.device": "light" });
    expect(keys).toEqual({ "em.theme.device": "light" });
  });
});
