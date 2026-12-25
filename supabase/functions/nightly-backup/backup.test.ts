import { describe, expect, it } from "vitest";
import { type BackupTools, monthlyReport, ownerEmail, readListing, runBackup } from "./backup";

const A = { household_id: "aaaaaaaa-0000-4000-8000-000000000001", backup: { n: 1 } };
const B = { household_id: "bbbbbbbb-0000-4000-8000-000000000002", backup: { n: 2 } };

/** A bucket in memory, holding `keys` to begin with. */
function bucket(now: string, keys: string[] = [], failing?: (key: string) => boolean) {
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
  };
  return { files, tools };
}

describe("runBackup", () => {
  it("saves each household encrypted, daily and as the month's first copy", async () => {
    const { files, tools } = bucket("2026-12-25T07:00:03Z");
    const result = await runBackup([A, B], tools);
    expect(result).toEqual({ saved: 2, savedMonthly: 2, problems: [], report: null });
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

describe("the owner's email", () => {
  it("is not sent on a quiet night", () => {
    expect(ownerEmail({ saved: 2, savedMonthly: 0, problems: [], report: null })).toBeNull();
  });

  it("asks for attention when something went wrong", () => {
    const email = ownerEmail({ saved: 1, savedMonthly: 0, problems: ["Broken."], report: null });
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
    });
  });

  it("refuses part of a list, or something else", () => {
    expect(() =>
      readListing("<ListBucketResult><IsTruncated>true</IsTruncated></ListBucketResult>"),
    ).toThrow(/too long/);
    expect(() => readListing("<html>")).toThrow(/unexpected/);
  });
});
