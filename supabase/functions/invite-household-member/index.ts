/**
 * Manage → Household → Invite someone (v0.60.0): the household's owner
 * invites an email address.
 *
 * 1. As the signed-in user (so the database checks they are the owner, the
 *    email and the 5-person limit), `invite_household_member` records the
 *    invite.
 * 2. With the project's secret key, Supabase Auth sends its Invite user
 *    email (through Bird, the custom SMTP), the same email the dashboard's
 *    Invite user sends. An email that already has an account gets no email:
 *    the person sees the invite in the app once they sign in.
 * 3. If the email can't be sent, the invite is taken back.
 *
 * Runs on Supabase Edge Functions (Deno). The secret key never reaches the
 * browser. Supabase provides SUPABASE_URL and the keys itself.
 */
import { allowedOrigin } from "../send-feedback/email.ts";
import {
  databaseMessage,
  inviteOutcome,
  InviteError,
  keyHeaders,
  pickKey,
  readInviteRequest,
} from "./invite.ts";

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = allowedOrigin(origin);
  return {
    ...(allowed ? { "Access-Control-Allow-Origin": allowed } : {}),
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    Vary: "Origin",
  };
}

const NOT_SENT = "The invite couldn't be sent. Please try again later.";

Deno.serve(async (request) => {
  const cors = corsHeaders(request.headers.get("Origin"));
  const reply = (status: number, body: Record<string, unknown>) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...cors, "Content-Type": "application/json" },
    });

  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return reply(405, { error: "Use POST." });

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const publicKey =
      pickKey(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS"), Deno.env.get("SUPABASE_ANON_KEY")) ??
      request.headers.get("apikey");
    const secretKey = pickKey(
      Deno.env.get("SUPABASE_SECRET_KEYS"),
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    );
    if (!url || !publicKey || !secretKey) {
      console.error("invite-household-member: SUPABASE_URL or a key is missing");
      throw new InviteError(NOT_SENT, 503);
    }
    const authorization = request.headers.get("Authorization");
    if (!authorization) throw new InviteError("Sign in to invite someone.", 401);
    const { householdId, email } = readInviteRequest(await request.json().catch(() => null));

    // As the signed-in user: Row Level Security and the function's checks apply.
    const asUser = (fn: string, args: Record<string, unknown>) =>
      fetch(`${url}/rest/v1/rpc/${fn}`, {
        method: "POST",
        headers: {
          apikey: publicKey,
          Authorization: authorization,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(args),
      });

    const recorded = await asUser("invite_household_member", {
      p_household_id: householdId,
      p_email: email,
    });
    const recordedBody: unknown = await recorded.json().catch(() => null);
    if (!recorded.ok) {
      const message = databaseMessage(recordedBody);
      if (message) throw new InviteError(message, 400);
      if (recorded.status === 401) throw new InviteError("Sign in to invite someone.", 401);
      console.error(`invite-household-member: recording answered ${recorded.status}`, recordedBody);
      throw new InviteError(NOT_SENT, 502);
    }
    const inviteId = recordedBody;

    const sent = await fetch(`${url}/auth/v1/invite`, {
      method: "POST",
      headers: { ...keyHeaders(secretKey), "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    const sentBody: unknown = await sent.json().catch(() => null);
    const outcome = inviteOutcome(sent.status, sentBody);
    if (outcome === "failed") {
      // Supabase Auth's answer (no secrets in it) goes to the logs.
      console.error(`invite-household-member: Auth answered ${sent.status}`, sentBody);
      await asUser("cancel_household_invite", { p_invite_id: inviteId });
      throw new InviteError(
        sent.status === 429 ? "Too many emails just now. Please try again in an hour." : NOT_SENT,
        502,
      );
    }
    return reply(200, { outcome });
  } catch (error) {
    if (error instanceof InviteError) return reply(error.status, { error: error.message });
    console.error("invite-household-member:", error);
    return reply(500, { error: NOT_SENT });
  }
});
