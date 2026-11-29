/**
 * The household's people (v0.60.0): its members and the emails invited to
 * join, and invites waiting for the signed-in user. The owner (who made the
 * household) invites people, cancels invites and removes members; a member
 * may leave. Membership changes no budget data.
 */
import { UserFacingError } from "./dataStore";
import { BAD_EMAIL, normalizeEmail } from "./signInDetails";

/** The most people a household holds, counting invites (the database checks it too). */
export const MAX_HOUSEHOLD_PEOPLE = 5;

export type MemberRole = "owner" | "member";

export interface HouseholdMember {
  userId: string;
  email: string;
  role: MemberRole;
}

/** An email invited to the household, not joined yet. */
export interface HouseholdInvite {
  id: string;
  email: string;
}

export interface HouseholdPeople {
  /** The owner first, then the rest by email. */
  members: HouseholdMember[];
  invites: HouseholdInvite[];
}

/** An invite to the signed-in user's email, from another household. */
export interface IncomingInvite {
  id: string;
  householdName: string;
  /** The email of whoever sent it ("" if their account is gone). */
  invitedBy: string;
}

/**
 * What became of an invite: Supabase Auth emailed it, or the email already
 * has an account, which gets no email (they see the invite when they sign in).
 */
export type InviteOutcome = "emailed" | "existingAccount";

/** Same messages as the database's invite_household_member. */
export const INVITE_MESSAGES = {
  member: "They already belong to this household",
  invited: "They are already invited",
  full: `A household can have at most ${MAX_HOUSEHOLD_PEOPLE} people, counting invites`,
  notOwner: "Only the household's owner can invite people",
} as const;

/** Same messages as the database's accept_household_invite. */
export const JOIN_MESSAGES = {
  shared: "You already share a household with other people. Leave it first (Manage → Household).",
  notEmpty:
    "Your own household already holds a budget, so you can't join another. Only an empty household can be swapped for an invite.",
  notFound: "Invite not found",
} as const;

/** The email to invite, trimmed and lowercased; throws a readable error if it is not one. */
export function cleanInviteEmail(text: string): string {
  const email = normalizeEmail(text);
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new UserFacingError(BAD_EMAIL);
  }
  return email;
}

/**
 * Checks an invite against the household's people, as the database does
 * (only the owner may invite; nobody twice; at most MAX_HOUSEHOLD_PEOPLE).
 * Returns the cleaned email.
 */
export function checkInvite(people: HouseholdPeople, userId: string, text: string): string {
  const email = cleanInviteEmail(text);
  if (!isOwner(people, userId)) throw new UserFacingError(INVITE_MESSAGES.notOwner);
  if (people.members.some((m) => normalizeEmail(m.email) === email)) {
    throw new UserFacingError(INVITE_MESSAGES.member);
  }
  if (people.invites.some((i) => i.email === email)) {
    throw new UserFacingError(INVITE_MESSAGES.invited);
  }
  if (placesLeft(people) <= 0) throw new UserFacingError(INVITE_MESSAGES.full);
  return email;
}

export function isOwner(people: HouseholdPeople, userId: string): boolean {
  return people.members.some((m) => m.userId === userId && m.role === "owner");
}

/** How many more people may be invited. */
export function placesLeft(people: HouseholdPeople): number {
  return Math.max(0, MAX_HOUSEHOLD_PEOPLE - people.members.length - people.invites.length);
}

/** The owner first, then members by email (as the database's household_people). */
export function sortMembers(members: HouseholdMember[]): HouseholdMember[] {
  return [...members].sort(
    (a, b) =>
      Number(b.role === "owner") - Number(a.role === "owner") ||
      a.email.toLowerCase().localeCompare(b.email.toLowerCase()),
  );
}

/** What to tell the owner once an invite is recorded. */
export function inviteSentMessage(email: string, outcome: InviteOutcome): string {
  return outcome === "emailed"
    ? `Invite sent to ${email}.`
    : `${email} already has an EnoughMoney account, so no email was sent. They'll see the invite the next time they sign in. Let them know.`;
}
