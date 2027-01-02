/**
 * The pure parts of the delete-account function: reading the request, what
 * Supabase Auth's answer to the password means, and the email to the owner.
 * No Deno APIs here, so the unit tests (Vitest) can import this file.
 */

/** The function's answer to a bad request, in words a person can act on. */
export class DeleteError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** One owned budget's fate, as delete_account_data takes it. */
export type DatabaseChoice =
  { household_id: string; name: string } | { household_id: string; give_to: string };

/** Same message as the app's WRONG_PASSWORD (src/models/signInDetails.ts). */
export const WRONG_PASSWORD = "Your current password is not right.";

/** The days a backup copy can outlive its budget (src/models/deleteAccount.ts has the same). */
export const BACKUP_DAYS = 31;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

/**
 * { password, choices } from a request body. Each choice either names its
 * budget (delete it) or the member who gets it, never both. Throws DeleteError.
 */
export function readDeleteRequest(body: unknown): { password: string; choices: DatabaseChoice[] } {
  const { password, choices } = (typeof body === "object" && body !== null ? body : {}) as {
    password?: unknown;
    choices?: unknown;
  };
  if (typeof password !== "string" || !password) throw new DeleteError("Enter your password.");
  if (!Array.isArray(choices)) throw new DeleteError("Say what happens to each budget.");
  return {
    password,
    choices: choices.map((choice: unknown) => {
      const { householdId, name, giveTo } = (choice ?? {}) as Record<string, unknown>;
      if (isId(householdId)) {
        if (isId(giveTo) && name === undefined)
          return { household_id: householdId, give_to: giveTo };
        if (typeof name === "string" && giveTo === undefined)
          return { household_id: householdId, name };
      }
      throw new DeleteError("Say what happens to each budget.");
    }),
  };
}

/** What to say when Supabase Auth didn't accept the password; null when it did. */
export function passwordProblem(status: number, body: unknown): DeleteError | null {
  if (status >= 200 && status < 300) return null;
  const { error_code: code } = (body ?? {}) as { error_code?: unknown };
  if (code === "invalid_credentials") return new DeleteError(WRONG_PASSWORD, 403);
  if (status === 429) return new DeleteError("Too many tries. Please wait a few minutes.", 429);
  return new DeleteError("Your password couldn't be checked. Please try again later.", 502);
}

/**
 * The email that asks the owner to delete what the app can't reach: messages
 * in the owner's own inbox. Nothing else about the person is kept.
 */
export function ownerNotice(userEmail: string, now: Date): { subject: string; text: string } {
  const by = new Date(+now + BACKUP_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return {
    subject: "EnoughMoney: someone deleted their account",
    text: [
      `${userEmail} deleted their EnoughMoney account.`,
      "Please delete their feedback and support emails from your inbox, then this email.",
      `Nothing else is needed: backup copies of the budgets they deleted are gone by ${by}.`,
      "",
    ].join("\n\n"),
  };
}
