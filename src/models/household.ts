/**
 * A person's budgets (v0.77.0, docs/proposals/multiple-budgets.md) and each
 * one's people (v0.60.0). A budget is a household: the app says "budget",
 * code and database keep "household". A budget has its members, the emails
 * invited to join, and an owner (who made it), who invites people, cancels
 * invites, removes members and may delete it; a member may leave.
 * Membership changes no budget data.
 */
import type { Backup } from "./backup";
import { UserFacingError } from "./dataStore";
import { BAD_EMAIL, normalizeEmail } from "./signInDetails";

/** The most people a budget holds, counting invites (the database checks it too). */
export const MAX_HOUSEHOLD_PEOPLE = 5;

/** The most budgets a person can be in (the database checks it too). */
export const MAX_BUDGETS = 20;

export type MemberRole = "owner" | "member";

/** One of the signed-in user's budgets, as Manage → Budgets lists it. */
export interface BudgetSummary {
  /** The household's id. */
  id: string;
  name: string;
  /** The signed-in user's own role in it. */
  role: MemberRole;
  /** How many people share it, the user included (invites left out). */
  people: number;
}

/** "Only you", "Shared with 1 person", "Shared with 3 people" (the user left out). */
export const sharedText = (people: number): string =>
  people <= 1 ? "Only you" : `Shared with ${people - 1} ${people === 2 ? "person" : "people"}`;

/** What to make a budget from (create_budget). */
export interface NewBudget {
  name: string;
  /**
   * What it starts with: a backup file, or the open budget's setup
   * (budgetCopy.ts). Left out: from scratch, with the starter envelopes and
   * the setup steps.
   */
  backup?: Backup;
  /** A budget of the user's whose other people join this one as members. */
  peopleOf?: string;
  /** Its money is all still to assign, so the assign notice shows (a copy). */
  toAssign?: boolean;
}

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
  member: "They already share this budget",
  invited: "They are already invited",
  full: `A budget can have at most ${MAX_HOUSEHOLD_PEOPLE} people, counting invites`,
  notOwner: "Only the budget's owner can invite people",
} as const;

/** Same messages as the database's create_budget, delete_budget and accept_household_invite. */
export const BUDGET_MESSAGES = {
  tooMany: `You already have ${MAX_BUDGETS} budgets, the most a person can have`,
  notMember: "You are not a member of this budget",
  notOwner: "Only the budget's owner can delete it",
  inviteNotFound: "Invite not found",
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
  return members.toSorted(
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
