import { describe, expect, it } from "vitest";
import {
  type BackupTools,
  copyTime,
  type DeletedHousehold,
  monthlyReport,
  ownerEmail,
  readAllPages,
  readListing,
  runBackup,
} from "./backup";

const A = { household_id: "aaaaaaaa-0000-4000-8000-000000000001", backup: { n: 1 } };
const B = { household_id: "bbbbbbbb-0000-4000-8000-000000000002", backup: { n: 2 } };

/** A bucket in memory, holding `keys` to begin with, and the deleted budgets. */
function bucket(
  now: string,
  keys: string[] = [],
  failing?: (key: string) => boolean,
  deleted: DeletedHousehold[] = [],
) {
  const forgotten: string[] = [];
  const files = new Map(keys.map((key) => [key, "old"]));
  const tools: BackupTools = {
    now: new Date(now),
    encrypt: async (text) => new TextEncoder().encode(`locked:${text}`),
    put: async (key, body) => {
      if (failing?.(key)) throw new Error("R2 answered 500 to an upload");
      files.set(key, new TextDecoder().decode(body));
    },
    listFolders: async (prefix) => [
      ...new Set(
        [...files.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => `${prefix}${key.slice(prefix.length).split("/")[0]}/`),
      ),
    ],
    listFiles: async (prefix) => [...files.keys()].filter((key) => key.startsWith(prefix)),
    listAllFiles: async (prefix) => [...files.keys()].filter((key) => key.startsWith(prefix)),
    remove: async (key) => {
      if (failing?.(key)) throw new Error("R2 answered 403 to a deletion");
      files.delete(key);
    },
    deletedHouseholds: async () => deleted,
    forget: async (householdId) => void forgotten.push(householdId),
  };
  return { files, tools, forgotten };
}

describe("runBackup", () => {
  it("saves each household encrypted, daily and as the month's first copy", async () => {
    const { files, tools } = bucket("2026-12-25T07:00:03Z");
    const result = await runBackup([A, B], tools);
    expect(result).toEqual({
      saved: 2,
      savedMonthly: 2,
      purged: 0,
      problems: [],
      report: null,
    });
    expect([...files.keys()].sort()).toEqual([
      "daily/2026-12-25/enough-money-2026-12-25-070003-aaaaaaaa.json.age",
      "daily/2026-12-25/enough-money-2026-12-25-070003-bbbbbbbb.json.age",
      "monthly/2026-12/enough-money-2026-12-25-070003-aaaaaaaa.json.age",
      "monthly/2026-12/enough-money-2026-12-25-070003-bbbbbbbb.json.age",
    ]);
    for (const body of files.values()) expect(body).toMatch(/^locked:/);
  });

  it("adds a monthly copy only for a household this month doesn't have", async () => {
    const { tools } = bucket("2026-12-25T07:00:00Z", [
      "daily/2026-12-24/x.json.age",
      "monthly/2026-12/enough-money-2026-12-01-070000-aaaaaaaa.json.age",
    ]);
    expect(await runBackup([A, B], tools)).toMatchObject({ saved: 2, savedMonthly: 1 });
  });

  it("saves the others when one household fails, and says which", async () => {
    const { tools } = bucket("2026-12-25T07:00:00Z", [], (key) => key.includes("aaaaaaaa"));
    const result = await runBackup([A, B], tools);
    expect(result.saved).toBe(1);
    expect(result.problems).toEqual([
      "Household aaaaaaaa wasn't fully saved (R2 answered 500 to an upload).",
    ]);
  });

  it("still saves the daily copies when the bucket can't be listed", async () => {
    const { tools } = bucket("2026-12-25T07:00:00Z");
    const broken = async () => {
      throw new Error("R2 answered 503 to a list");
    };
    const result = await runBackup([A], { ...tools, listFolders: broken, listFiles: broken });
    expect(result).toMatchObject({ saved: 1, savedMonthly: 0 });
    expect(result.problems).toHaveLength(2);
  });

  it("reports a missing previous night, but not on the first night ever", async () => {
    const gap = bucket("2026-12-25T07:00:00Z", ["daily/2026-12-22/x.json.age"]);
    expect((await runBackup([A], gap.tools)).problems).toEqual([
      "The night before (2026-12-24) has no backup.",
    ]);
    // A second run on the first day sees only today's folder.
    const again = bucket("2026-12-25T09:00:00Z", ["daily/2026-12-25/x.json.age"]);
    expect((await runBackup([A], again.tools)).problems).toEqual([]);
  });

  it("reports an empty export as a problem", async () => {
    const { tools } = bucket("2026-12-25T07:00:00Z");
    expect((await runBackup([], tools)).problems).toHaveLength(1);
  });
});

describe("copies of deleted budgets", () => {
  const copy = (day: string, id: string, folder = `daily/${day}`) =>
    `${folder}/enough-money-${day}-070003-${id}.json.age`;
  const gone = (deleted_at: string, name_shared = false): DeletedHousehold => ({
    household_id: "cccccccc-0000-4000-8000-000000000003",
    deleted_at,
    name_shared,
  });

  it("go once the lock ends, monthly ones too; others and younger ones stay", async () => {
    const keys = [
      copy("2026-12-25", "cccccccc"),
      copy("2026-12-01", "cccccccc", "monthly/2026-12"),
      copy("2026-12-26", "cccccccc"),
      copy("2026-12-25", "aaaaaaaa"),
      copy("2027-01-24", "aaaaaaaa"),
    ];
    // 30 days after the 26th's copy to the second: still locked.
    const { files, tools, forgotten } = bucket("2027-01-25T07:00:03Z", keys, undefined, [
      gone("2026-12-26T15:00:00Z"),
    ]);
    const result = await runBackup([A], tools);
    expect(result).toMatchObject({ purged: 2, problems: [] });
    expect([...files.keys()].filter((k) => k.includes("cccccccc"))).toEqual([keys[2]]);
    expect(files.has(keys[3])).toBe(true);
    expect(forgotten).toEqual([]);
  });

  it("are all gone on the 31st night, and the budget is then forgotten", async () => {
    const keys = [copy("2026-12-26", "cccccccc"), copy("2027-01-25", "aaaaaaaa")];
    const { files, tools, forgotten } = bucket("2027-01-26T07:00:01Z", keys, undefined, [
      gone("2026-12-26T15:00:00Z"),
    ]);
    expect(await runBackup([A], tools)).toMatchObject({ purged: 1, problems: [] });
    expect([...files.keys()].some((k) => k.includes("cccccccc"))).toBe(false);
    expect(forgotten).toEqual([gone("").household_id]);
  });

  it("keeps a budget on the list for its first day, in case a run was under way", async () => {
    const { tools, forgotten } = bucket("2027-01-02T07:00:00Z", [], undefined, [
      gone("2027-01-02T06:59:50Z"),
    ]);
    await runBackup([A], tools);
    expect(forgotten).toEqual([]);
  });

  it("are never deleted for a budget that is only missing", async () => {
    const keys = [copy("2026-11-01", "cccccccc")];
    const { files, tools } = bucket("2027-01-02T07:00:00Z", keys);
    expect((await runBackup([], tools)).purged).toBe(0);
    expect(files.has(keys[0])).toBe(true);
  });

  it("stay, and the owner hears, when another budget's look the same", async () => {
    const keys = [copy("2026-11-01", "cccccccc")];
    const { files, tools, forgotten } = bucket("2027-01-02T07:00:00Z", keys, undefined, [
      gone("2026-11-02T00:00:00Z", true),
    ]);
    const result = await runBackup([A], tools);
    expect(result.problems.join()).toContain("shares its start with another");
    expect([files.has(keys[0]), forgotten]).toEqual([true, []]);
  });

  it("stay on the list, and the owner hears, when R2 refuses", async () => {
    const keys = [copy("2026-11-01", "cccccccc")];
    const { tools, forgotten } = bucket(
      "2027-01-02T07:00:00Z",
      keys,
      (key) => key.includes("cccccccc"),
      [gone("2026-11-02T00:00:00Z")],
    );
    const result = await runBackup([A], tools);
    expect(result).toMatchObject({ saved: 1, purged: 0 });
    expect(result.problems.join()).toContain("still has old copies (R2 answered 403");
    expect(forgotten).toEqual([]);
  });

  it("don't stop the backup when the list can't be read", async () => {
    const { tools } = bucket("2027-01-02T07:00:00Z");
    const result = await runBackup([A], {
      ...tools,
      deletedHouseholds: async () => {
        throw new Error("The database answered 404");
      },
    });
    expect(result.saved).toBe(1);
    expect(result.problems.join()).toContain("couldn't be checked (The database answered 404)");
  });

  it("are told apart by the time in their names", () => {
    expect(copyTime(copy("2026-12-25", "cccccccc"))?.toISOString()).toBe(
      "2026-12-25T07:00:03.000Z",
    );
    expect(copyTime("daily/2026-12-25/notes-cccccccc.json.age")).toBeNull();
  });
});

describe("the owner's email", () => {
  it("is not sent on a quiet night", () => {
    expect(
      ownerEmail({ saved: 2, savedMonthly: 0, purged: 1, problems: [], report: null }),
    ).toBeNull();
  });

  it("asks for attention when something went wrong", () => {
    const email = ownerEmail({
      saved: 1,
      savedMonthly: 0,
      purged: 0,
      problems: ["Broken."],
      report: null,
    });
    expect(email?.subject).toBe("EnoughMoney backup needs attention");
    expect(email?.text).toContain("Broken.");
  });

  it("sums up last month on the 1st, across a new year", async () => {
    const { tools } = bucket("2027-01-01T07:00:00Z", ["daily/2026-12-31/x.json.age"]);
    const result = await runBackup([A], tools);
    expect(result.report).toMatch(/^1 of 31 nights in December 2026 have a backup\./);
    expect(ownerEmail(result)?.subject).toBe("EnoughMoney backups: monthly summary");
  });

  it("lists no dates when every night has a copy", () => {
    const nights = new Set(
      Array.from({ length: 28 }, (_, i) => `2027-02-${`${i + 1}`.padStart(2, "0")}`),
    );
    expect(monthlyReport(nights, new Date("2027-03-01T07:00:00Z"))).toBe(
      "28 of 28 nights in February 2027 have a backup.",
    );
  });
});

describe("readListing", () => {
  it("reads files and folders", () => {
    const xml =
      '<?xml version="1.0"?><ListBucketResult xmlns="x"><Prefix>daily/</Prefix><IsTruncated>false</IsTruncated>' +
      "<Contents><Key>daily/a.age</Key></Contents>" +
      "<CommonPrefixes><Prefix>daily/2026-12-24/</Prefix></CommonPrefixes>" +
      "<CommonPrefixes><Prefix>daily/2026-12-25/</Prefix></CommonPrefixes></ListBucketResult>";
    expect(readListing(xml)).toEqual({
      files: ["daily/a.age"],
      folders: ["daily/2026-12-24/", "daily/2026-12-25/"],
      next: null,
    });
  });

  it("refuses part of a list, or something else", () => {
    expect(() =>
      readListing("<ListBucketResult><IsTruncated>true</IsTruncated></ListBucketResult>"),
    ).toThrow(/next page/);
    expect(() => readListing("<html>")).toThrow(/unexpected/);
  });

  it("reads every page of a long list", async () => {
    const pages: Record<string, string> = {
      first:
        "<ListBucketResult><IsTruncated>true</IsTruncated><Contents><Key>a</Key></Contents>" +
        "<NextContinuationToken>x&amp;y=</NextContinuationToken></ListBucketResult>",
      "x&y=":
        "<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>b</Key></Contents></ListBucketResult>",
    };
    const all = await readAllPages(async (next) => readListing(pages[next ?? "first"]));
    expect(all.files).toEqual(["a", "b"]);
  });
});
