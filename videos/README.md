# Video tutorials

Short how-to videos for the website, from basic tasks to rarely used ones.
This folder keeps everything about them that belongs in git: the list of
planned videos, and each video's transcript and captions. Nothing here is
built or served; the site only serves what is in `landing/` (see "Where the
video files go" below).

The list was drafted in the claude.ai project on 2026-12-01 from v0.60.3.
This file is now its living copy. Check it against `docs/SPEC.md` before
recording, and update it when features change.

## Layout

One folder per video, named with a short slug (`getting-started`,
`add-a-transaction`):

- `transcript.md`: what is said, by chapter with timestamps, plus a header
  (what it covers, length, app version recorded, status) and the YouTube
  title, description and chapters.
- `captions.vtt`: WebVTT captions timed to the current cut. Upload it to
  YouTube as subtitles, or serve it with the video as a `<track>`.

Video files (`.mp4`, `.mov`, `.webm`) are kept out of git (`.gitignore`): a
re-cut would add another copy to the repository's history every time.

## Where the video files go

Not decided yet. Two options:

- **YouTube (likely).** Upload the video with the transcript's description
  and `captions.vtt`. To show a video on the landing page, the Content
  Security Policy in `vite.config.ts` needs
  `frame-src https://www.youtube-nocookie.com` (it applies to the app too, so
  ask the owner first, as `landing/README.md` says), or the page links to
  YouTube instead of embedding.
- **Served from enoughmoney.app.** Put the files a page uses in
  `landing/videos/`, which is served at `https://enoughmoney.app/videos/`
  (the `.mp4`, a poster `.jpg` and a copy of `captions.vtt`). The policy's
  `default-src 'self'` already allows a `<video>` from the site itself.
  Cloudflare serves files up to 25 MiB each; the Getting started draft is
  9 MiB. Those files would be in git, so this suits a few short, final
  videos; for many, a Cloudflare R2 bucket on its own subdomain is the
  better place (and needs that subdomain in `media-src`).

## How the drafts are made

Recorded from a build of the app with the in-memory store (made-up demo
data, never the household's real budget), driven by Playwright at phone size
(412 × 892), with a tap marker on every tap. Narration is timed to the
recording; the draft voice is ffmpeg's flite synthesizer, to be replaced by a
recorded voice for the final cut. Music is an original instrumental under the
voice.

## Made so far

- `getting-started/`: items 1–9 below as one video (2:41), first draft,
  2026-12-02. Chapters 4 to 8 are out of date (see its transcript).

## Planned videos

### Getting started

1. Accept an invite and choose a password
2. Sign in, and reset a forgotten password
3. Install the app on your phone
4. Create your household
5. Add a checking account
6. Add a credit card (and what its payment envelope is)
7. Add a tracking account (savings, loans)
8. Create envelope groups and envelopes
9. Tour of the Budget page

### Planning the month

10. Set Expected income
11. Start a new month's plan in three steps: income, envelopes, amounts
12. Set Planned amounts
13. Assign money to envelopes (the green Available to Assign banner)
14. Assign with the number pad, including + and − math
15. Over Assigned: take money back from an envelope
16. Upload an envelope plan from a CSV
17. Switch months

### Everyday transactions

18. Add a transaction
19. Record income
20. Edit or delete a transaction
21. Split a transaction across envelopes
22. Transfer between accounts
23. Pay a credit card
24. Not enough in the envelope: covering it from another envelope
25. Move money between envelopes
26. Add tags to a transaction

### Envelopes

27. The envelope sheet: money flow, plan line, this month's transactions
28. Saved money: how it builds up, and moving it into Remaining
29. Set a savings goal
30. Set a due day
31. Rename an envelope, move it to another group, or delete it
32. Collapse groups, and use Compact rows

### Accounts

33. The accounts list and All accounts
34. What the account figures mean (Month start, Current balance, Money in and out)
35. Edit or close an account
36. Search, filter and sort transactions
37. Fold days, and show more transactions

### Importing from your bank

38. Import a bank CSV
39. Import a credit card CSV (flipping signs)
40. Read the preview: duplicates, skipped rows, matches to transactions you entered
41. The To review list: marking imported deposits as Income
42. Set up income rules

### Reconciling and cleanup

43. Mark transactions reconciled
44. Batch edits: change the date, move to another account, or delete ticked rows
45. Tag many transactions at once

### Credit cards

46. Available to pay, Remaining debt and the credit card debt strip
47. Extra paid: paying down old debt

### Manage

48. Rename and merge payees
49. Create, edit and delete tags
50. Reorder groups and envelopes
51. Invite someone to your household, or leave a household
52. Change your display name, email or password
53. Appearance: light or dark mode and theme colour
54. Back up and restore
55. Give feedback
56. Update to a new version (the "new version available" banner)

### Desktop

57. Using EnoughMoney on a computer: sidebar and side panel
