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
}

export interface BackupResult {
  /** Households saved tonight. */
  saved: number;
  /** Monthly copies saved tonight: 0 once the month has them all. */
  savedMonthly: number;
  /** What went wrong, in words for the owner; empty when all is well. */
  problems: string[];
  /** The monthly summary, on the 1st only. */
  report: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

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

/** The files and folders in an S3 "list objects" answer (XML). */
export function readListing(xml: string): { files: string[]; folders: string[] } {
  if (!xml.includes("<ListBucketResult")) throw new Error("R2 sent an unexpected list");
  // One page holds 1,000 names. Stopping is safer than judging by part of it.
  if (tagValues(xml, "IsTruncated")[0] === "true") throw new Error("R2's list is too long to read");
  return {
    files: tagValues(xml, "Key"),
    folders: [...xml.matchAll(/<CommonPrefixes>(.*?)<\/CommonPrefixes>/gs)].flatMap((m) =>
      tagValues(m[1] ?? "", "Prefix"),
    ),
  };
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
 * which a run that never started could not report itself.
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
  return {
    saved,
    savedMonthly,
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
