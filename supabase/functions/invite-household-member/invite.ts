/**
 * The pure parts of the invite-household-member function: reading the
 * request, the API keys from the environment, and what Supabase Auth's
 * answer to an invite means. No Deno APIs here, so the unit tests (Vitest)
 * can import this file.
 */

/** The function's answer to a bad request, in words a person can act on. */
export class InviteError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export interface InviteRequest {
  householdId: string;
  email: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** { householdId, email } from a request body, the email trimmed and lowercased. Throws InviteError. */
export function readInviteRequest(body: unknown): InviteRequest {
  const value = (key: string) =>
    typeof body === "object" && body !== null && key in body
      ? (body as Record<string, unknown>)[key]
      : undefined;
  const householdId = value("householdId");
  const email = value("email");
  if (typeof householdId !== "string" || !UUID.test(householdId)) {
    throw new InviteError("Household not found.");
  }
  if (typeof email !== "string" || !email.trim()) throw new InviteError("Enter an email address.");
  return { householdId, email: email.trim().toLowerCase() };
}

/**
 * A key from Supabase's environment: the new keys come as a JSON object of
 * named keys (SUPABASE_SECRET_KEYS, SUPABASE_PUBLISHABLE_KEYS; "default" is
 * the one made first), the legacy ones as a plain string. Null when neither
 * is set.
 */
export function pickKey(namedKeys: string | undefined, legacy: string | undefined): string | null {
  if (namedKeys) {
    try {
      const keys = JSON.parse(namedKeys) as Record<string, unknown>;
      const key = keys.default ?? Object.values(keys)[0];
      if (typeof key === "string" && key) return key;
    } catch {
      // Not JSON: fall back to the legacy key.
    }
  }
  return legacy || null;
}

/**
 * Headers that call Supabase with a key. The new keys (sb_…) go only in
 * `apikey`; a legacy JWT key also goes in Authorization, as before.
 */
export function keyHeaders(key: string): Record<string, string> {
  return key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
}

/**
 * What Supabase Auth's answer to POST /auth/v1/invite means: the invite
 * email went out, the email already has an account (no email is sent: they
 * see the invite once they sign in), or it failed.
 */
export function inviteOutcome(
  status: number,
  body: unknown,
): "emailed" | "existingAccount" | "failed" {
  if (status >= 200 && status < 300) return "emailed";
  const field = (key: string) =>
    typeof body === "object" && body !== null && key in body
      ? String((body as Record<string, unknown>)[key])
      : "";
  const code = field("error_code") || field("code");
  const message = field("msg") || field("message");
  if (code === "email_exists" || /already been registered/i.test(message)) return "existingAccount";
  return "failed";
}

/**
 * The database's answer to a call, as the message to show: our SQL functions
 * raise readable messages with these codes (as the app's supabaseStore).
 */
export function databaseMessage(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const { code, message } = body as { code?: unknown; message?: unknown };
  if (typeof message !== "string") return null;
  return ["23514", "23505", "P0002", "22023", "42501"].includes(String(code)) ? message : null;
}
