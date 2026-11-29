import { describe, expect, it } from "vitest";
import {
  databaseMessage,
  inviteOutcome,
  InviteError,
  keyHeaders,
  pickKey,
  readInviteRequest,
} from "./invite";

const HOUSEHOLD = "8f14e45f-ceea-467a-9575-6a9e5f1d2b3c";

describe("readInviteRequest", () => {
  it("trims and lowercases the email", () => {
    expect(readInviteRequest({ householdId: HOUSEHOLD, email: "  Sam@Example.COM " })).toEqual({
      householdId: HOUSEHOLD,
      email: "sam@example.com",
    });
  });

  it("refuses a missing email or household", () => {
    expect(() => readInviteRequest({ householdId: HOUSEHOLD, email: " " })).toThrow(
      "Enter an email address.",
    );
    expect(() => readInviteRequest({ householdId: "nope", email: "a@b.c" })).toThrow(InviteError);
    expect(() => readInviteRequest(null)).toThrow("Household not found.");
  });
});

describe("pickKey", () => {
  it("takes the default named key first", () => {
    expect(pickKey('{"other":"sb_secret_2","default":"sb_secret_1"}', "legacy")).toBe(
      "sb_secret_1",
    );
    expect(pickKey('{"only":"sb_secret_2"}', undefined)).toBe("sb_secret_2");
  });

  it("falls back to the legacy key", () => {
    expect(pickKey(undefined, "eyJlegacy")).toBe("eyJlegacy");
    expect(pickKey("not json", "eyJlegacy")).toBe("eyJlegacy");
    expect(pickKey(undefined, undefined)).toBeNull();
  });
});

describe("keyHeaders", () => {
  it("sends new keys only as apikey, legacy ones as a bearer too", () => {
    expect(keyHeaders("sb_secret_x")).toEqual({ apikey: "sb_secret_x" });
    expect(keyHeaders("eyJx")).toEqual({ apikey: "eyJx", Authorization: "Bearer eyJx" });
  });
});

describe("inviteOutcome", () => {
  it("reads Supabase Auth's answer", () => {
    expect(inviteOutcome(200, { id: "u" })).toBe("emailed");
    expect(inviteOutcome(422, { error_code: "email_exists", msg: "…" })).toBe("existingAccount");
    expect(
      inviteOutcome(422, { msg: "A user with this email address has already been registered" }),
    ).toBe("existingAccount");
    expect(inviteOutcome(429, { error_code: "over_email_send_rate_limit" })).toBe("failed");
    expect(inviteOutcome(500, null)).toBe("failed");
  });
});

describe("databaseMessage", () => {
  it("passes on our functions' readable messages only", () => {
    expect(databaseMessage({ code: "23505", message: "They are already invited" })).toBe(
      "They are already invited",
    );
    expect(databaseMessage({ code: "XX000", message: "internal" })).toBeNull();
    expect(databaseMessage("nope")).toBeNull();
  });
});
