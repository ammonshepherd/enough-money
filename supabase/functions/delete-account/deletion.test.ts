import { describe, expect, it } from "vitest";
import { BACKUP_COPY_DAYS } from "../../../src/models/deleteAccount";
import { WRONG_PASSWORD as APP_WRONG_PASSWORD } from "../../../src/models/signInDetails";
import {
  BACKUP_DAYS,
  DeleteError,
  ownerNotice,
  passwordProblem,
  readDeleteRequest,
  WRONG_PASSWORD,
} from "./deletion";

const HOME = "aaaaaaaa-0000-4000-8000-000000000001";
const SAM = "bbbbbbbb-0000-4000-8000-000000000002";

describe("readDeleteRequest", () => {
  it("turns each choice into the database's words", () => {
    expect(
      readDeleteRequest({
        password: "secret",
        choices: [
          { householdId: HOME, name: "Home" },
          { householdId: SAM, giveTo: SAM },
        ],
      }),
    ).toEqual({
      password: "secret",
      choices: [
        { household_id: HOME, name: "Home" },
        { household_id: SAM, give_to: SAM },
      ],
    });
    expect(readDeleteRequest({ password: "x", choices: [] }).choices).toEqual([]);
  });

  it.each([
    null,
    {},
    { password: "", choices: [] },
    { password: "x" },
    { password: "x", choices: [null] },
    { password: "x", choices: [{ householdId: HOME }] },
    { password: "x", choices: [{ householdId: "home", name: "Home" }] },
    { password: "x", choices: [{ householdId: HOME, giveTo: "sam" }] },
    { password: "x", choices: [{ householdId: HOME, name: "Home", giveTo: SAM }] },
  ])("refuses %j", (body) => {
    expect(() => readDeleteRequest(body)).toThrow(DeleteError);
  });
});

describe("passwordProblem", () => {
  it("is null only when Supabase Auth accepted the password", () => {
    expect(passwordProblem(200, {})).toBeNull();
    expect(passwordProblem(400, { error_code: "invalid_credentials" })?.message).toBe(
      WRONG_PASSWORD,
    );
    expect(passwordProblem(429, null)?.status).toBe(429);
    expect(passwordProblem(500, null)?.status).toBe(502);
  });
});

it("tells the owner whose messages to delete, and by when the copies are gone", () => {
  const { text } = ownerNotice("sam@mail.test", new Date("2027-01-02T15:00:00Z"));
  expect(text).toContain("sam@mail.test deleted their EnoughMoney account.");
  expect(text).toContain("gone by 2027-02-02");
});

it("has the same words and days as the app", () => {
  expect(WRONG_PASSWORD).toBe(APP_WRONG_PASSWORD);
  expect(BACKUP_DAYS).toBe(BACKUP_COPY_DAYS);
});
