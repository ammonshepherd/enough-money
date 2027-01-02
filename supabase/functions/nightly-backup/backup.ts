/**
 * The pure parts of the nightly-backup function: what a night's run saves,
 * where it goes in the R2 bucket and what the owner is told. No Deno or
 * network code here (index.ts passes those in), so the unit tests (Vitest)
 * can import this file.
 */

/** One household's backup, as `nightly_backup_export` returns it. */
export interface HouseholdBackup {
  household_id: string;
  backup: unknown;
}

/** A deleted budget that may still have copies, from `deleted_households_to_purge`. */
export interface DeletedHousehold {
  household_id: string;
  deleted_at: string;
  /** A living budget's copies carry the same name, so none may be deleted. */
  name_shared: boolean;
}

/** What a run needs from outside: the bucket, the encryption and the clock. */
export interface BackupTools {
  now: Date;
  encrypt: (text: string) => Promise<Uint8Array>;
  /** Saves one file in the bucket; throws when it can't. */
  put: (key: string, body: Uint8Array) => Promise<void>;
  /** The "folders" directly under a prefix, e.g. "daily/2026-12-25/". */
  listFolders: (prefix: string) => Promise<string[]>;
  /** The names of the files under a prefix. */
  listFiles: (prefix: string) => Promise<string[]>;
  /** Every file under a prefix, in its folders too. */
  listAllFiles: (prefix: string) => Promise<string[]>;
  /** Deletes one file; throws when it can't (the bucket lock refuses a young one). */
  remove: (key: string) => Promise<void>;
  /** The deleted budgets whose copies are still to go. */
  deletedHouseholds: () => Promise<readonly DeletedHousehold[]>;
  /** Takes one off that list: its last copy is gone. */
  forget: (householdId: string) => Promise<void>;
}

export interface BackupResult {
  /** Households saved tonight. */
  saved: number;
  /** Monthly copies saved tonight: 0 once the month has them all. */
  savedMonthly: number;
  /** Copies of deleted budgets deleted tonight. */
  purged: number;
  /** What went wrong, in words for the owner; empty when all is well. */
  problems: string[];
  /** The monthly summary, on the 1st only. */
  report: string | null;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * How old a deleted budget's copy must be to be deleted: the bucket lock's
 * 30 days, and an hour more because a run's files arrive a little after the
 * time in their names. So the last copy goes on the 31st night at the latest.
 */
const LOCKED_MS = 30 * DAY_MS + HOUR_MS;

/** The date in UTC, "2026-12-25". */
export const dayOf = (date: Date) => date.toISOString().slice(0, 10);

/**
 * A file's name: the date and time (UTC), then the start of the household's
 * id, which tells households apart without naming them.
 */
export function backupFileName(householdId: string, now: Date): string {
  const stamp = now.toISOString().slice(0, 19).replace("T", "-").replaceAll(":", "");
  return `enough-money-${stamp}-${shortId(householdId)}.json.age`;
}

const shortId = (householdId: string) => householdId.slice(0, 8);

/** Problem text only: an error's message, never a household's data. */
const reason = (error: unknown) => (error instanceof Error ? error.message : "unknown error");

/** The value inside every `<tag>` of an S3 list answer. */
function tagValues(xml: string, tag: string): string[] {
  return [...xml.matchAll(new RegExp(`<${tag}>([^<]*)</${tag}>`, "g"))].map((m) => m[1] ?? "");
}

export interface ListingPage {
  files: string[];
  folders: string[];
  /** Asks for the next page; null on the last. */
  next: string | null;
}

/** One page (up to 1,000 names) of an S3 "list objects" answer (XML). */
export function readListing(xml: string): ListingPage {
  if (!xml.includes("<ListBucketResult")) throw new Error("R2 sent an unexpected list");
  const next = tagValues(xml, "NextContinuationToken")[0]?.replaceAll("&amp;", "&") || null;
  // Stopping is safer than judging by part of a list.
  if (tagValues(xml, "IsTruncated")[0] === "true" && !next) {
    throw new Error("R2's list is missing its next page");
  }
  return {
    next,
    files: tagValues(xml, "Key"),
    folders: [...xml.matchAll(/<CommonPrefixes>(.*?)<\/CommonPrefixes>/gs)].flatMap((m) =>
      tagValues(m[1] ?? "", "Prefix"),
    ),
  };
}

/** Every page of a list, put together. `fetchPage` gets the page to ask for, null for the first. */
export async function readAllPages(
  fetchPage: (next: string | null) => Promise<ListingPage>,
): Promise<{ files: string[]; folders: string[] }> {
  const files: string[] = [];
  const folders: string[] = [];
  let next: string | null = null;
  do {
    const page: ListingPage = await fetchPage(next);
    files.push(...page.files);
    folders.push(...page.folders);
    if (page.next !== null && page.next === next) throw new Error("R2 repeated a page of its list");
    next = page.next;
  } while (next !== null);
  return { files, folders };
}

/** When a copy was made, from its name; null when it isn't a name of ours. */
export function copyTime(key: string): Date | null {
  const stamp = /\/enough-money-(\d{4}-\d\d-\d\d)-(\d\d)(\d\d)(\d\d)-[0-9a-f]{8}\.json\.age$/.exec(
    key,
  );
  const time = stamp && new Date(`${stamp[1]}T${stamp[2]}:${stamp[3]}:${stamp[4]}Z`);
  return time && !Number.isNaN(+time) ? time : null;
}

/**
 * Deletes the copies of deleted budgets that are past the bucket lock
 * (docs/proposals/delete-account.md). Works only from the list of deleted
 * budgets, never from "this budget is missing", so an emptied database can't
 * make it delete backups.
 */
async function purgeDeleted(tools: BackupTools, problems: string[]): Promise<number> {
  const { now, listAllFiles, remove, deletedHouseholds, forget } = tools;
  let purged = 0;
  try {
    const deleted = await deletedHouseholds();
    if (!deleted.length) return 0;
    const files = [...(await listAllFiles("daily/")), ...(await listAllFiles("monthly/"))];
    for (const { household_id, deleted_at, name_shared } of deleted) {
      const copies = files.filter((file) => file.endsWith(`-${shortId(household_id)}.json.age`));
      if (name_shared && copies.length) {
        problems.push(
          `Deleted household ${shortId(household_id)} shares its start with another, so its copies weren't deleted.`,
        );
        continue;
      }
      try {
        let left = copies.length;
        for (const copy of copies) {
          const made = copyTime(copy);
          if (!made || +now - +made < LOCKED_MS) continue;
          await remove(copy);
          left--;
          purged++;
        }
        // Not in its first day: a run already under way may still add a copy.
        if (left === 0 && +now - +new Date(deleted_at) > DAY_MS) await forget(household_id);
      } catch (error) {
        problems.push(
          `Deleted household ${shortId(household_id)} still has old copies (${reason(error)}).`,
        );
      }
    }
  } catch (error) {
    problems.push(`The copies of deleted households couldn't be checked (${reason(error)}).`);
  }
  return purged;
}

/** The nights of the month before `now`, and which of them have a copy. */
export function monthlyReport(nights: ReadonlySet<string>, now: Date): string {
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const days: string[] = [];
  for (let d = first; d.getUTCMonth() === first.getUTCMonth(); d = new Date(+d + DAY_MS)) {
    days.push(dayOf(d));
  }
  const missing = days.filter((day) => !nights.has(day));
  const month = first.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const summary = `${days.length - missing.length} of ${days.length} nights in ${month} have a backup.`;
  return missing.length ? `${summary}\nNo backup on: ${missing.join(", ")}.` : summary;
}

/**
 * One night's run: every household is encrypted and saved under
 * `daily/<date>/`, and under `monthly/<month>/` when this month has no copy
 * of it yet (so a failed 1st is made up the next night). One household
 * failing doesn't stop the others. Also reports a missing previous night,
 * which a run that never started could not report itself. Last, the copies
 * of deleted budgets that are old enough go.
 */
export async function runBackup(
  households: readonly HouseholdBackup[],
  tools: BackupTools,
): Promise<BackupResult> {
  const { now, encrypt, put, listFolders, listFiles } = tools;
  const today = dayOf(now);
  const month = today.slice(0, 7);
  const problems: string[] = [];
  if (households.length === 0) problems.push("There was no household to back up.");

  // null when the bucket can't be listed: tonight's copies still matter more.
  const nights = await listFolders("daily/")
    .then((folders) => new Set(folders.map((f) => f.slice("daily/".length, -1))))
    .catch((error: unknown) => {
      problems.push(`The earlier copies couldn't be listed (${reason(error)}).`);
      return null;
    });
  const monthly = await listFiles(`monthly/${month}/`).catch((error: unknown) => {
    problems.push(`This month's copies couldn't be listed (${reason(error)}).`);
    return null;
  });

  let saved = 0;
  let savedMonthly = 0;
  for (const { household_id, backup } of households) {
    const name = backupFileName(household_id, now);
    try {
      const file = await encrypt(`${JSON.stringify(backup, null, 2)}\n`);
      await put(`daily/${today}/${name}`, file);
      saved++;
      const hasMonthly = monthly?.some((f) => f.endsWith(`-${shortId(household_id)}.json.age`));
      if (monthly && !hasMonthly) {
        await put(`monthly/${month}/${name}`, file);
        savedMonthly++;
      }
    } catch (error) {
      problems.push(`Household ${shortId(household_id)} wasn't fully saved (${reason(error)}).`);
    }
  }

  const yesterday = dayOf(new Date(+now - DAY_MS));
  const hasEarlier = nights && [...nights].some((night) => night < yesterday);
  if (hasEarlier && !nights.has(yesterday)) {
    problems.push(`The night before (${yesterday}) has no backup.`);
  }
  const purged = await purgeDeleted(tools, problems);
  return {
    saved,
    savedMonthly,
    purged,
    problems,
    report: now.getUTCDate() === 1 && nights ? monthlyReport(nights, now) : null,
  };
}

/** The email to the owner, or null on a quiet night. Counts and dates only. */
export function ownerEmail(result: BackupResult): { subject: string; text: string } | null {
  const { saved, savedMonthly, problems, report } = result;
  if (!problems.length && !report) return null;
  const tonight = `Saved tonight: ${saved} daily and ${savedMonthly} monthly copies.`;
  return {
    subject: problems.length
      ? "EnoughMoney backup needs attention"
      : "EnoughMoney backups: monthly summary",
    text: `${[...problems, report, tonight].filter(Boolean).join("\n\n")}\n`,
  };
}
