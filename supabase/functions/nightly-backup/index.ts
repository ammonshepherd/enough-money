/**
 * Nightly backup: exports every household, encrypts each file and uploads it
 * to a private Cloudflare R2 bucket (docs/proposals/nightly-backups.md), then
 * deletes the old copies of budgets deleted in the app
 * (docs/proposals/delete-account.md).
 *
 * Runs on Supabase Edge Functions (Deno). The database starts it each night
 * (`private.schedule_nightly_backup`). Its address is public and it takes no
 * sign-in, so every call must carry the start password, which the database
 * checks before it exports anything.
 *
 *   BACKUP_PUBLIC_KEY     encrypts ("age1…", from npm run backup:key); it
 *                         can't open a file, only the owner's private key can
 *   R2_ACCOUNT_ID         the Cloudflare account
 *   R2_BUCKET             the bucket's name
 *   R2_ACCESS_KEY_ID      an R2 key that reaches only that bucket
 *   R2_SECRET_ACCESS_KEY
 *
 * BIRD_API_KEY, FEEDBACK_TO and FEEDBACK_FROM (see send-feedback) send the
 * owner's emails. SUPABASE_URL and the keys are provided by Supabase.
 */
import { Encrypter } from "npm:age-encryption@0.4.0";
import { AwsClient } from "npm:aws4fetch@1.0.20";
import { keyHeaders, pickKey } from "../invite-household-member/invite.ts";
import { birdHost } from "../send-feedback/email.ts";
import {
  type DeletedHousehold,
  type HouseholdBackup,
  ownerEmail,
  readAllPages,
  readListing,
  runBackup,
} from "./backup.ts";

const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/** A function secret; throws with its name (never its value) when missing. */
function setting(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** Calls one of the database's functions with the project's secret key. */
function callDatabase(name: string, args: Record<string, unknown>): Promise<Response> {
  const key = pickKey(
    Deno.env.get("SUPABASE_SECRET_KEYS"),
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
  );
  if (!key) throw new Error("The project's secret key is missing");
  return fetch(`${setting("SUPABASE_URL")}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { ...keyHeaders(key), "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
}

/** Every household's backup, or null when the start password is wrong. */
async function exportHouseholds(secret: string): Promise<HouseholdBackup[] | null> {
  const response = await callDatabase("nightly_backup_export", { p_secret: secret });
  if (response.ok) return (await response.json()) as HouseholdBackup[];
  const { code } = (await response.json().catch(() => ({}))) as { code?: string };
  if (code === "28P01") return null; // the database refused the start password
  // Only the code: a database message could quote someone's data.
  throw new Error(`The export failed (${response.status} ${code ?? "no code"})`);
}

/** The list of deleted budgets whose copies are still to go. */
const deletedList = {
  deletedHouseholds: async () => {
    const response = await callDatabase("deleted_households_to_purge", {});
    if (!response.ok) throw new Error(`The database answered ${response.status}`);
    return (await response.json()) as DeletedHousehold[];
  },
  forget: async (householdId: string) => {
    const response = await callDatabase("forget_deleted_household", {
      p_household_id: householdId,
    });
    if (!response.ok) throw new Error(`The database answered ${response.status}`);
  },
};

/** Reading and writing the R2 bucket through its S3-compatible API. */
function r2Bucket() {
  const client = new AwsClient({
    accessKeyId: setting("R2_ACCESS_KEY_ID"),
    secretAccessKey: setting("R2_SECRET_ACCESS_KEY"),
    service: "s3",
    region: "auto",
    retries: 3,
  });
  // R2_ENDPOINT is only for trying the function against a stand-in for R2.
  const endpoint =
    Deno.env.get("R2_ENDPOINT") ?? `https://${setting("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`;
  const url = `${endpoint}/${setting("R2_BUCKET")}`;

  /** With `delimiter` "/", only what is directly under the prefix. */
  const list = (prefix: string, delimiter?: "/") =>
    readAllPages(async (next) => {
      const query = new URLSearchParams({
        "list-type": "2",
        prefix,
        ...(delimiter && { delimiter }),
        ...(next !== null && { "continuation-token": next }),
      });
      const response = await client.fetch(`${url}?${query}`);
      if (!response.ok) throw new Error(`R2 answered ${response.status} to a list`);
      return readListing(await response.text());
    });
  return {
    listFolders: async (prefix: string) => (await list(prefix, "/")).folders,
    listFiles: async (prefix: string) => (await list(prefix, "/")).files,
    listAllFiles: async (prefix: string) => (await list(prefix)).files,
    remove: async (key: string) => {
      const response = await client.fetch(`${url}/${key}`, { method: "DELETE" });
      if (!response.ok) throw new Error(`R2 answered ${response.status} to a deletion`);
    },
    put: async (key: string, body: Uint8Array) => {
      const response = await client.fetch(`${url}/${key}`, {
        method: "PUT",
        body: body as Uint8Array<ArrayBuffer>,
        headers: { "Content-Type": "application/octet-stream" },
      });
      if (!response.ok) throw new Error(`R2 answered ${response.status} to an upload`);
    },
  };
}

/** Emails the owner through Bird. A failure is only logged: the run is over. */
async function sendEmail({ subject, text }: { subject: string; text: string }): Promise<void> {
  try {
    const apiKey = setting("BIRD_API_KEY");
    const response = await fetch(`${birdHost(apiKey)}/v1/email/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: setting("FEEDBACK_FROM"),
        to: [setting("FEEDBACK_TO")],
        subject,
        text,
        category: "transactional",
        track_opens: false,
        track_clicks: false,
      }),
    });
    if (!response.ok) throw new Error(`Bird answered ${response.status}`);
  } catch (error) {
    console.error("nightly-backup: the owner's email wasn't sent:", error);
  }
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return reply(405, { error: "Use POST." });
  const secret = request.headers.get("x-backup-secret");
  if (!secret) return reply(401, { error: "Not allowed." });

  try {
    const households = await exportHouseholds(secret);
    if (!households) return reply(401, { error: "Not allowed." });

    const encrypter = new Encrypter();
    encrypter.addRecipient(setting("BACKUP_PUBLIC_KEY"));
    const result = await runBackup(households, {
      now: new Date(),
      encrypt: (text) => encrypter.encrypt(text),
      ...r2Bucket(),
      ...deletedList,
    });
    const { saved, savedMonthly, purged, problems } = result;
    console.log(
      `nightly-backup: ${saved} daily, ${savedMonthly} monthly, ${purged} old copies deleted`,
      problems,
    );
    const email = ownerEmail(result);
    if (email) await sendEmail(email);
    return reply(problems.length ? 500 : 200, { saved, savedMonthly, purged, problems });
  } catch (error) {
    const problem = error instanceof Error ? error.message : "unknown error";
    console.error("nightly-backup:", problem);
    await sendEmail({
      subject: "EnoughMoney backup needs attention",
      text: `Tonight's backup didn't run: ${problem}.\n`,
    });
    return reply(500, { error: "The backup failed; see the function's logs." });
  }
});
