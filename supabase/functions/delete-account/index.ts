/**
 * Manage → Account Info → Delete account (docs/proposals/delete-account.md):
 * deletes the signed-in person and their data.
 *
 * 1. Supabase Auth says who is signed in and checks the password they typed.
 *    Checking it here, not only in the browser, means an unlocked phone is
 *    not enough.
 * 2. With the project's secret key, `delete_account_data` deletes or hands
 *    over each budget they own, and deletes everything else about them, the
 *    sign-in included, all or nothing.
 * 3. Bird emails the owner, to delete any messages from them in the inbox.
 *    The deletion stands if that fails.
 *
 * Runs on Supabase Edge Functions (Deno). The secret key never reaches the
 * browser. BIRD_API_KEY, FEEDBACK_TO and FEEDBACK_FROM are send-feedback's.
 */
import { databaseMessage, keyHeaders, pickKey } from "../invite-household-member/invite.ts";
import { allowedOrigin, birdHost } from "../send-feedback/email.ts";
import { DeleteError, ownerNotice, passwordProblem, readDeleteRequest } from "./deletion.ts";

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = allowedOrigin(origin);
  return {
    ...(allowed ? { "Access-Control-Allow-Origin": allowed } : {}),
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    Vary: "Origin",
  };
}

const NOT_DELETED =
  "Your account couldn't be deleted. Nothing was changed. Please try again later.";

/** Emails the owner. Problems are only logged, without the person's address. */
async function tellOwner(userEmail: string): Promise<void> {
  try {
    const apiKey = Deno.env.get("BIRD_API_KEY");
    const to = Deno.env.get("FEEDBACK_TO");
    const from = Deno.env.get("FEEDBACK_FROM");
    if (!apiKey || !to || !from) throw new Error("a Bird setting is missing");
    const response = await fetch(`${birdHost(apiKey)}/v1/email/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [to],
        ...ownerNotice(userEmail, new Date()),
        category: "transactional",
        track_opens: false,
        track_clicks: false,
      }),
    });
    if (!response.ok) throw new Error(`Bird answered ${response.status}`);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown error";
    console.error(`delete-account: an account was deleted, but the owner wasn't told: ${reason}`);
  }
}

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
      console.error("delete-account: SUPABASE_URL or a key is missing");
      throw new DeleteError(NOT_DELETED, 503);
    }
    const authorization = request.headers.get("Authorization");
    if (!authorization) throw new DeleteError("Sign in first.", 401);
    const { password, choices } = readDeleteRequest(await request.json().catch(() => null));

    const who = await fetch(`${url}/auth/v1/user`, {
      headers: { Authorization: authorization, apikey: publicKey },
    });
    const user = (who.ok ? await who.json() : null) as { id?: string; email?: string } | null;
    if (!user?.id || !user.email) throw new DeleteError("Sign in first.", 401);

    const checked = await fetch(`${url}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: publicKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email: user.email, password }),
    });
    const problem = passwordProblem(checked.status, await checked.json().catch(() => null));
    if (problem) throw problem;

    const deleted = await fetch(`${url}/rest/v1/rpc/delete_account_data`, {
      method: "POST",
      headers: { ...keyHeaders(secretKey), "Content-Type": "application/json" },
      body: JSON.stringify({ p_user_id: user.id, p_choices: choices }),
    });
    if (!deleted.ok) {
      const body: unknown = await deleted.json().catch(() => null);
      const message = databaseMessage(body);
      if (message) throw new DeleteError(message, 409);
      // Only the code: a database message could quote someone's data.
      const code = (body as { code?: unknown } | null)?.code;
      console.error(`delete-account: the database answered ${deleted.status} ${code ?? ""}`);
      throw new DeleteError(NOT_DELETED, 502);
    }
    await tellOwner(user.email);
    return reply(200, { deleted: true });
  } catch (error) {
    if (error instanceof DeleteError) return reply(error.status, { error: error.message });
    const name = error instanceof Error ? error.name : "unknown error";
    console.error("delete-account:", name);
    return reply(500, { error: NOT_DELETED });
  }
});
