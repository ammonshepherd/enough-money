/**
 * Starter envelopes (v0.70.0, `docs/proposals/onboarding.md`): every new
 * budget is created with these two groups and six envelopes, so a new
 * budget never asks for groups or envelopes. `create_household` in
 * `supabase/migrations/20261216031000_starter_envelopes.sql` makes the same
 * ones; the memory store reads this list. No budget math: they start with
 * nothing in them.
 */
export const STARTER_ENVELOPES: readonly { group: string; envelopes: readonly string[] }[] = [
  { group: "Monthly", envelopes: ["Rent/Mortgage", "Utilities", "Phone"] },
  { group: "Frequent", envelopes: ["Groceries", "Gas", "General"] },
];
