---
name: enoughmoney-docs
description: Writes and maintains EnoughMoney's documentation in the project's own style - code comments and TSDoc, docs/SPEC.md, CLAUDE.md, docs/proposals/, public/whats-new.json notes, migration header comments, READMEs, commit messages and PR descriptions. Use it whenever a change in this repo needs its docs written or brought up to date (any version bump, any behaviour change, any new file, migration or Edge Function), when asked to document, comment, explain or tidy comments in code, to write a PR description or commit message, to draft a "what's new" note, or to check that SPEC.md and CLAUDE.md still match the code, even if the request doesn't say "documentation".
---

# EnoughMoney documentation

EnoughMoney's docs are the only living copy of its decisions. The owner is
learning Vite, React and TypeScript and reads every PR, so docs need to be
right, findable and plain. Three sources make up the whole picture, and each
fact lives in exactly one of them:

| Where                       | What belongs there                                                                                   |
| --------------------------- | ---------------------------------------------------------------------------------------------------- |
| `CLAUDE.md`                 | Decided math, budgeting rules and process: what must not change without the owner's OK               |
| `supabase/migrations/*.sql` | The exact database: columns, constraints, SQL functions, RLS, grants                                 |
| `docs/SPEC.md`              | Everything else: structure, data model summary, screens, CSV import, look and feel, §9 Not built yet |

Supporting docs: `docs/proposals/<name>.md` (specs and open decisions),
`docs/testing.md`, `landing/README.md`, a README beside each Edge Function,
and `public/whats-new.json` (the household's release notes).

If two sources disagree, the code and migrations are the truth: fix the
docs, and tell the owner if the code looks wrong instead.

## Voice (all docs)

- Plain English, short sentences, present tense. Say what the user sees or
  what a value means, not how impressive it is. No marketing words.
- Name things exactly as the app shows them, in its capitals: Available to
  Assign, Saved, Planned, Spent, Remaining debt, Manage → Household. Money
  is written `$0.00`. Debt is shown negative.
- The product is **EnoughMoney**, one word (the domain stays
  `enoughmoney.app`; "Budget Buddy" and "Enough Money" are old names).
- Point to code with the name and file: `` `planToCopy` in
`src/models/envelopePlan.ts` ``. That lets a reader jump straight there.
- Record when a decision was made with its version: "(decided in v0.42.0)",
  "(v0.57.0)". Later readers use these to find the PR that explains why.
- Never put real bank data, names or amounts from `private/` or the
  production database in any doc; use made-up examples.

## Code comments

The code is commented for a reader who knows the domain but not the file.
Good comments explain meaning and reasons; types already explain shape.

- **File header** (`/** ... */` at the top of a model or controller): what
  feature this is, the version it came in, and whether it touches budget
  math. Pattern from `src/models/payCard.ts`:

  ```ts
  /**
   * Pay card (v0.64.0): a card's payment envelope offers to fill in the
   * transaction form with a payment to the card, a Transfer from the account
   * that paid it last. Nothing is saved until the user saves the form. Display
   * only: it changes no budget math.
   */
  ```

- **Exported functions and types** get TSDoc (`/** */`) saying what the
  result means in budget terms and the rules at its edges (when it is 0,
  what is left out, what wins a tie). Mention parameters by name in
  backticks only when the sentence needs them; don't add `@param` lists
  that repeat the types.
- **Fields of interfaces** get a one-line `/** */` when the name alone
  isn't enough ("The account the payment comes from, or null when there is
  none to pick.").
- **Inline `//` comments** explain _why_ something non-obvious is done
  (a browser quirk, a rule from CLAUDE.md, an order that matters), never
  what the next line plainly does.
- When code changes, fix or delete the comments it made wrong in the same
  change. A stale comment is worse than none.
- Views (`src/views/`) are display only, so they need fewer comments: note
  only layout or accessibility choices a reader would otherwise undo.
- Budget math is explained in `budgetMath.ts` and CLAUDE.md, never
  re-explained in a view or controller; point to it instead.

## Migrations

Start every migration file with a `--` comment that says why the change is
needed and what it does to existing rows (or that it changes none). The PR
reports the same data changes as counts. See
`supabase/migrations/20261210024327_household_invites_grants.sql`.

## SPEC.md and CLAUDE.md

When behaviour changes, update them in the same PR as the code:

1. **Decided rule or math changed?** Update CLAUDE.md, in the section that
   already covers it, with the version and the code pointer. CLAUDE.md is
   long, so edit the existing bullet rather than adding a new one that
   repeats it.
2. **Anything else the user can see or the structure changed?** Update the
   matching SPEC.md section (§5 Screens has one heading per page).
3. **Version bump?** Set SPEC.md's `Version described: X.Y.Z.` line to the
   new version, every time, so the file always describes one version.
4. **Something in §9 Not built yet shipped, or a new idea was decided but
   not built?** Move or add it there, saying which version built the part
   that shipped.
5. If a new kind of source appears, add it to the table at the top of
   SPEC.md.

Docs-only changes (CLAUDE.md, docs, proposals, skills) get no version bump
and no what's new note.

## Proposals

Specs handed over from claude.ai are committed to
`docs/proposals/<name>.md` before building starts. Each opens with a status
line, kept current:

```md
# Proposal: merging duplicate transactions

Status: **decided 2026-12-05, shipped in v0.63.0.**
```

Use `## The request`, then `## Decided` (bold lead words per point) and,
while anything is open, `## Open questions`. When it ships, update the
status line and SPEC.md; the repo is the only living copy of specs.

## What's new notes (`public/whats-new.json`)

Every version bump adds one note keyed by the version, newest first: one
plain sentence for the household, at most 140 characters, saying what they
will notice (not how it was built). Use the app's names and curly
apostrophes and quotes (’ “ ”), as the newest notes do.

- Good: "Tap Pay card on a card’s payment envelope to fill in a payment of
  everything it holds, ready to save."
- Not this: "Added payCard.ts with cardPaymentAmount and wired it into
  EnvelopeRow."

Draft the note, show it to the owner in chat and wait for their approval
before committing it. `scripts/whatsNew.test.ts` fails while
package.json's version has no note.

## Commit messages

```
Short summary of the change (v0.64.1)

A wrapped paragraph (about 72 columns) saying what changed for the user
and anything surprising about how. No file-by-file list.

Co-Authored-By: <the attribution line the session gives>
```

Docs-only commits leave the version out of the subject.

## PR descriptions

Title: the commit subject. Body, in this order:

```md
## What changes

What the household will notice, then any non-obvious reason or fix.
Bullets for parallel items (phone, compact, desktop).

**New concept:** one short paragraph explaining a Vite, React, TypeScript,
CSS or Postgres idea this PR uses for the first time, with the concrete
example from the diff. Skip it when nothing is new. Explain without talking
down.

## Docs

Which of CLAUDE.md, SPEC.md (and which sections), proposals and READMEs
changed and why.

## Tests

- `npm run format`, `npm run lint`: result
- Unit tests: N passed (M skipped)
- UI tests (Playwright, phone and desktop): N passed; what was updated
- Integration tests: result, or not run and why
- Migration data changes, as counts (or "no rows changed")
```

End with the attribution line the session gives. Report what was not run
plainly; never imply a check passed that didn't run.

## Before finishing

- Run `npx prettier --write` on changed Markdown and JSON (or
  `npm run format`), since CI checks formatting.
- Re-read each doc you touched against the diff: every new name, file,
  version and number in the docs must match the code.
- For a version bump, check the four places agree: `package.json`,
  SPEC.md's Version described line, `whats-new.json`, and the PR title.
