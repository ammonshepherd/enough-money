/**
 * Picks the app's data store once, at build time. Vite replaces
 * import.meta.env.VITE_DATA_STORE with a constant, so a normal build never
 * ships the in-memory test store (or its sample data, opened with `?sample`).
 * The localStorage key `em.memory.bare` makes new households as before
 * v0.70.0 (no starter envelopes, no setup overlay), for UI tests that build their own
 * (`signInWithHousehold` in e2e/helpers.ts); a key, not the URL, so a
 * test's `page.goto("./#…")` keeps it.
 */
import type { DataStore } from "./dataStore";
import { createMemoryStore } from "./memoryStore";
import { withSampleData } from "./sampleData";
import { createSupabaseStore } from "./supabaseStore";

export const store: DataStore =
  import.meta.env.VITE_DATA_STORE === "memory"
    ? withSampleData(
        createMemoryStore({
          newBudgetSetup: localStorage.getItem("em.memory.bare") !== "1",
        }),
        window.location.search,
      )
    : createSupabaseStore();
