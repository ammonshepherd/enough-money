/**
 * Picks the app's data store once, at build time. Vite replaces
 * import.meta.env.VITE_DATA_STORE with a constant, so a normal build never
 * ships the in-memory test store (or its sample data, opened with `?sample`).
 */
import type { DataStore } from "./dataStore";
import { createMemoryStore } from "./memoryStore";
import { withSampleData } from "./sampleData";
import { createSupabaseStore } from "./supabaseStore";

export const store: DataStore =
  import.meta.env.VITE_DATA_STORE === "memory"
    ? withSampleData(createMemoryStore(), window.location.search)
    : createSupabaseStore();
