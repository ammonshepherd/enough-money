/**
 * DataStore that keeps everything in memory. Used only for UI tests
 * (`VITE_DATA_STORE=memory`), so Playwright can exercise every screen without
 * a real Supabase project. It mirrors the database rules the UI relies on.
 */
import { DELETE_ACCOUNT_MESSAGES, nameMatches } from "./deleteAccount";
import { paymentEnvelopeName } from "./accounts";
import { APP_VERSION } from "./appInfo";
import { BACKUP_FORMAT, BACKUP_VERSION, type Backup, validateBackup, withFreshIds } from "./backup";
import { BATCH_MESSAGES, MAX_BATCH, MAX_PAYEE_LENGTH, cleanPayee } from "./batchEdits";
import { UserFacingError, type DataStore, type UserSession } from "./dataStore";
import { EXPIRED_LINK, MIN_PASSWORD_LENGTH } from "./emailLink";
import { checkExpectedIncome, nameKey } from "./envelopePlan";
import { checkDueRule, dueColumns, dueRuleFrom } from "./dueDates";
import { cleanFeedback } from "./feedback";
import { checkGoalDetails, checkGoalEnvelope, goalColumns, goalFrom } from "./goals";
import {
  BUDGET_MESSAGES,
  checkInvite,
  MAX_BUDGETS,
  sortMembers,
  type HouseholdInvite,
  type HouseholdMember,
  type HouseholdPeople,
  type IncomingInvite,
  type MemberRole,
} from "./household";
import {
  applyPayeeMerge,
  cleanPayeeName,
  findPayee,
  payeeKey,
  planPayeeMerge,
  remembersPayee,
} from "./payees";
import {
  cleanDisplayName,
  EMAIL_TAKEN,
  normalizeEmail,
  SAME_PASSWORD,
  WRONG_PASSWORD,
} from "./signInDetails";
import { MAX_SPLIT_LINES } from "./splits";
import { STARTER_ENVELOPES } from "./starterEnvelopes";
import { finishProblem, reconciledByImport, STATEMENT_MESSAGES } from "./statements";
import {
  MAX_TAGS_PER_TRANSACTION,
  checkTagNameFree,
  cleanTagDetails,
  type TagDetails,
} from "./tags";
import { asImportFormat } from "./transactionImport";
import { MERGE_MESSAGES, planMerge, voidedCopy } from "./transactionMerge";
import type { Cents } from "./money";
import type { BudgetData, SetupStep, Transaction } from "./types";

/** One household: its data, and who is in it besides the signed-in user. */
interface Home {
  data: BudgetData;
  /** The signed-in user's role in it. */
  role: MemberRole;
  otherMembers: HouseholdMember[];
  invites: HouseholdInvite[];
}

/** Same message as the import_transactions SQL function. */
const MATCH_CHANGED =
  "A transaction to match has changed since the preview. Choose the file again.";

/** Same message as the database's allocation check. */
const TRACKING_ALONE = "A tracking account stands alone: no envelopes, Income or transfers";
const CARD_DEBT_ONLY = "Only a card purchase without an envelope can be put on card debt";

/**
 * `newBudgetSetup: false` (the UI tests' `em.memory.bare`, see store.ts)
 * makes new households as before v0.70.0: no starter envelopes and no setup
 * overlay, for tests that build their own. Every rule is unchanged.
 */
export function createMemoryStore({ newBudgetSetup = true } = {}): DataStore {
  let session: UserSession | null = null;
  // The password last used to sign in or set, checked by the changes in
  // Manage (any password signs in, as before). Null: any is accepted.
  let password: string | null = null;
  // A Change email waiting for its links, and emails other accounts use.
  let pendingEmail: string | null = null;
  // The display name, kept across signing out like Supabase's user metadata.
  let displayName = "";
  const otherAccounts = new Set(["taken@example.com"]);
  // The user's households, newest first, and the one loaded last, which
  // changes by a row's id go to (the app loads a budget before changing it).
  let homes: Home[] = [];
  let open: Home | null = null;
  // Invites to emails from households the UI tests pretend exist:
  // "joiner@example.com" has one waiting.
  let incoming: (IncomingInvite & { email: string })[] = [
    {
      id: "invite-parkers",
      email: "joiner@example.com",
      householdName: "The Parkers",
      invitedBy: "pat@example.com",
    },
  ];
  const listeners = new Set<(s: UserSession | null, signedOut: boolean) => void>();
  const id = () => crypto.randomUUID();

  const budget = (): BudgetData => {
    if (!session || !open) throw new UserFacingError("Sign in first");
    return open.data;
  };
  /** One of the user's households, as Row Level Security shows them: others don't exist. */
  const homeOf = (householdId: string, missing = "Budget not found"): Home => {
    if (!session) throw new UserFacingError("Sign in first");
    const home = homes.find((h) => h.data.household.id === householdId);
    if (!home) throw new UserFacingError(missing);
    return home;
  };
  const setSession = (next: UserSession | null) => {
    const signedOut = session !== null && next === null;
    session = next;
    listeners.forEach((listener) => listener(next, signedOut));
  };
  const nextPosition = (items: { position: number }[]) =>
    items.reduce((max, item) => Math.max(max, item.position + 1), 0);
  /** Like the SQL reorder functions: the list must name every item once. */
  const reorder = (items: { id: string; position: number }[], ids: string[], stale: string) => {
    if (ids.length !== items.length || !items.every((item) => ids.includes(item.id))) {
      throw new UserFacingError(stale);
    }
    for (const item of items) item.position = ids.indexOf(item.id);
  };
  /** Unlinks a transfer side: a typed-in one is deleted, an imported one becomes Uncategorized. */
  const release = (tx: Transaction) => {
    tx.transferId = null;
    tx.isTransfer = false;
    if (tx.importKey === null) {
      budget().transactions = budget().transactions.filter((t) => t !== tx);
    }
  };
  /** Like the SQL release_transfer: unlinks a transaction and releases its other side. */
  const releaseTransfer = (transactionId: string) => {
    const tx = budget().transactions.find((t) => t.id === transactionId);
    if (!tx?.transferId) return;
    const others = budget().transactions.filter((t) => t.transferId === tx.transferId && t !== tx);
    tx.transferId = null;
    tx.isTransfer = false;
    others.forEach(release);
  };
  /** Like the SQL remove_transactions: rows from a bank file are voided (keeping their import key), the rest go. */
  const removeTransactions = (ids: ReadonlySet<string>) => {
    const b = budget();
    b.transactions = b.transactions.flatMap((t) =>
      !ids.has(t.id) ? [t] : t.importKey === null ? [] : [voidedCopy(t)],
    );
  };
  /** Like the SQL set_transaction_tags: undefined keeps `current`; else at most 20 known tags. */
  const tagIdsFor = (wanted: string[] | undefined, current: string[]): string[] => {
    if (wanted === undefined) return [...current];
    const unique = [...new Set(wanted)];
    if (unique.length > MAX_TAGS_PER_TRANSACTION) {
      throw new UserFacingError(`A transaction can have at most ${MAX_TAGS_PER_TRANSACTION} tags`);
    }
    if (unique.some((tagId) => !budget().tags.some((t) => t.id === tagId))) {
      throw new UserFacingError("Tag not found");
    }
    return unique;
  };
  /** Like the database checks on the tags table. */
  const checkTag = (tag: TagDetails, exceptId?: string): TagDetails => {
    const clean = cleanTagDetails(tag);
    checkTagNameFree(budget().tags, clean.name, exceptId);
    return clean;
  };
  /** Like the SQL remember_payee trigger: lists a payee not listed yet (ignoring case). */
  const rememberPayee = (b: BudgetData, name: string) => {
    if (!findPayee(b.payees, name)) b.payees.push({ id: id(), name: name.trim() });
  };
  /** Like the month_plans table: one row per month, removed when cleared (null). */
  const setExpectedIncome = (month: string, amount: Cents | null) => {
    checkExpectedIncome(month, amount);
    const b = budget();
    b.monthPlans = b.monthPlans.filter((p) => p.month !== month);
    if (amount !== null) b.monthPlans.push({ month, expectedIncome: amount });
  };
  const envelopeMonth = (envelopeId: string, month: string) => {
    const b = budget();
    if (!b.envelopes.some((e) => e.id === envelopeId)) {
      throw new UserFacingError("Envelope not found");
    }
    let record = b.envelopeMonths.find((r) => r.envelopeId === envelopeId && r.month === month);
    if (!record) {
      record = { envelopeId, month, assigned: 0, released: 0, planned: 0 };
      b.envelopeMonths.push(record);
    }
    return record;
  };

  /** Like the SQL batch functions' shared check (private.batch_transactions). */
  const batchOf = (transactionIds: string[]): Transaction[] => {
    if (transactionIds.length > MAX_BATCH) throw new UserFacingError(BATCH_MESSAGES.tooMany);
    const b = budget();
    const unique = new Set(transactionIds);
    const txs = b.transactions.filter((t) => unique.has(t.id) && !t.voided);
    if (txs.length !== unique.size) throw new UserFacingError(BATCH_MESSAGES.notFound);
    if (txs.some((t) => t.isTransfer || t.allocations.length > 1)) {
      throw new UserFacingError(BATCH_MESSAGES.notBasic);
    }
    if (txs.some((t) => b.accounts.find((a) => a.id === t.accountId)?.closedAt)) {
      throw new UserFacingError(BATCH_MESSAGES.closed);
    }
    return txs;
  };

  const emptyHousehold = (name: string, setupStep: SetupStep = "done"): BudgetData => ({
    household: { id: id(), name, setupStep },
    accounts: [],
    groups: [],
    envelopes: [],
    envelopeMonths: [],
    transactions: [],
    incomeRules: [],
    tags: [],
    goals: [],
    payees: [],
    monthPlans: [],
    statements: [],
  });
  /** Like restore_backup into a new household: what the file holds, under `name`. */
  const fromBackup = (name: string, backup: Backup, setupStep: SetupStep): BudgetData => {
    const file = withFreshIds(validateBackup(structuredClone(backup)));
    const linesOf = (transactionId: string) =>
      file.transaction_allocations
        .filter((x) => x.transaction_id === transactionId)
        .map((x) => ({ envelopeId: x.category_id, amount: x.amount }));
    const tagsOf = (transactionId: string) =>
      (file.transaction_tags ?? [])
        .filter((x) => x.transaction_id === transactionId)
        .map((x) => x.tag_id);
    const data: BudgetData = {
      household: { id: id(), name, setupStep },
      accounts: file.accounts.map((a) => ({
        id: a.id,
        name: a.name,
        type: a.type,
        openingBalance: a.opening_balance,
        openingDate: a.opening_date,
        onBudget: a.on_budget,
        closedAt: a.closed_at,
        importFormat: asImportFormat(a.import_format ?? null),
      })),
      groups: file.category_groups.map((g) => ({ id: g.id, name: g.name, position: g.position })),
      envelopes: file.categories.map((e) => ({
        id: e.id,
        groupId: e.group_id,
        name: e.name,
        position: e.position,
        cardAccountId: e.card_account_id,
        due: dueRuleFrom(e),
      })),
      envelopeMonths: file.category_months.map((m) => ({
        envelopeId: m.category_id,
        month: m.month,
        assigned: m.assigned,
        released: m.released,
        planned: m.planned,
      })),
      transactions: file.transactions
        .map((t) => ({
          id: t.id,
          accountId: t.account_id,
          date: t.date,
          amount: t.amount,
          payee: t.payee,
          memo: t.memo,
          isTransfer: t.is_transfer,
          isIncome: t.is_income,
          onCardDebt: t.on_card_debt ?? false,
          transferId: t.transfer_id,
          voided: t.voided,
          allocations: linesOf(t.id),
          importKey: t.import_key,
          reconciled: t.reconciled,
          tagIds: tagsOf(t.id),
        }))
        .sort((x, y) => y.date.localeCompare(x.date)),
      incomeRules: file.income_rules.map((r) => ({
        id: id(),
        pattern: r.pattern,
        accountId: r.account_id,
      })),
      tags: (file.tags ?? []).map((t) => ({ id: t.id, name: t.name, color: t.color })),
      goals: (file.envelope_goals ?? []).map((g) => ({
        id: id(),
        envelopeId: g.category_id,
        ...goalFrom(g),
        archivedAt: g.archived_at,
      })),
      payees: [],
      monthPlans: (file.month_plans ?? []).map((m) => ({
        month: m.month,
        expectedIncome: m.expected_income,
      })),
      statements: (file.account_statements ?? []).map((s) => ({
        id: id(),
        accountId: s.account_id,
        endDate: s.end_date,
        balance: s.balance,
      })),
    };
    // Like restore_backup: the file's own list, else the typed payees.
    if (file.payees) {
      data.payees = file.payees.map((p) => ({ id: id(), name: p.name }));
    } else {
      for (const t of file.transactions) {
        if (
          remembersPayee(
            { payee: t.payee, isTransfer: t.is_transfer },
            undefined,
            t.source === "csv",
          )
        ) {
          rememberPayee(data, t.payee);
        }
      }
    }
    return data;
  };

  /** A household's people, the signed-in user among them. */
  const people = ({ role, otherMembers, invites }: Home): HouseholdPeople => {
    const me: HouseholdMember = { userId: session!.userId, email: session!.email, role };
    return { members: sortMembers([me, ...otherMembers]), invites };
  };
  /** Like private.check_budget_room. */
  const checkBudgetRoom = () => {
    if (homes.length >= MAX_BUDGETS) throw new UserFacingError(BUDGET_MESSAGES.tooMany);
  };
  const checkHouseholdName = (name: string) => {
    // The database's check on households.name.
    const length = name.trim().length;
    if (length < 1 || length > 100) {
      throw new UserFacingError("A budget name must be 1–100 characters");
    }
  };

  const checkCurrentPassword = (typed: string) => {
    if (!session) throw new UserFacingError("Sign in first");
    if (password !== null && typed !== password) throw new UserFacingError(WRONG_PASSWORD);
  };

  return {
    async getSession() {
      return session;
    },
    onSessionChange(callback) {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    async signIn(email, typed) {
      password = typed;
      setSession({ userId: "memory-user", email, displayName });
    },
    async signOut() {
      setSession(null);
    },
    // Like Supabase: any token signs in an invited user, except "expired" (for
    // tests). A Change email address link: "half" is the first of its two.
    async verifyEmailLink(link) {
      if (link.tokenHash === "expired") throw new UserFacingError(EXPIRED_LINK);
      if (link.type === "email_change") {
        if (link.tokenHash === "half") return null;
        const next = {
          userId: "memory-user",
          email: pendingEmail ?? session?.email ?? "changed@example.com",
          displayName,
        };
        pendingEmail = null;
        setSession(next);
        return next;
      }
      const next = { userId: "memory-user", email: "invited@example.com", displayName };
      setSession(next);
      return next;
    },
    async setPassword(next) {
      if (!session) throw new UserFacingError("Sign in first");
      if (next.length < MIN_PASSWORD_LENGTH) {
        throw new UserFacingError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
      }
      password = next;
    },
    async changePassword(current, next) {
      checkCurrentPassword(current);
      if (next.length < MIN_PASSWORD_LENGTH) {
        throw new UserFacingError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
      }
      if (next === current) throw new UserFacingError(SAME_PASSWORD);
      password = next;
    },
    async changeEmail(current, newEmail) {
      checkCurrentPassword(current);
      const email = normalizeEmail(newEmail);
      if (otherAccounts.has(email)) throw new UserFacingError(EMAIL_TAKEN);
      // Nothing changes until the emailed links are opened (verifyEmailLink).
      pendingEmail = email;
    },
    async setDisplayName(name) {
      if (!session) throw new UserFacingError("Sign in first");
      displayName = cleanDisplayName(name);
      setSession({ ...session, displayName });
    },
    // Like delete_account_data, after the function's password check.
    async deleteAccount(typed, choices) {
      checkCurrentPassword(typed);
      const owned = homes.filter((h) => h.role === "owner");
      const chosen = new Map(choices.map((c) => [c.householdId, c]));
      if (
        chosen.size !== choices.length ||
        chosen.size !== owned.length ||
        !owned.every((h) => chosen.has(h.data.household.id))
      ) {
        throw new UserFacingError(DELETE_ACCOUNT_MESSAGES.changed);
      }
      for (const home of owned) {
        const choice = chosen.get(home.data.household.id)!;
        if ("giveTo" in choice) {
          if (!home.otherMembers.some((m) => m.userId === choice.giveTo)) {
            throw new UserFacingError(DELETE_ACCOUNT_MESSAGES.notShared);
          }
        } else if (!nameMatches(choice.name, home.data.household.name)) {
          throw new UserFacingError(DELETE_ACCOUNT_MESSAGES.name);
        }
      }
      const email = normalizeEmail(session!.email);
      incoming = incoming.filter((i) => i.email !== email);
      homes = [];
      open = null;
      password = null;
      pendingEmail = null;
      displayName = "";
      setSession(null);
    },
    async accountGone() {
      return false; // there is no other device
    },
    async sendPasswordReset() {
      // Nothing to send; Supabase too answers the same whether or not the account exists.
    },

    async listBudgets() {
      if (!session) throw new UserFacingError("Sign in first");
      return homes.map(({ data, role, otherMembers }) => ({
        id: data.household.id,
        name: data.household.name,
        role,
        people: otherMembers.length + 1,
      }));
    },
    async load(householdId) {
      if (!session) throw new UserFacingError("Sign in first");
      const home =
        householdId === undefined
          ? homes[0]
          : homes.find((h) => h.data.household.id === householdId);
      if (!home) return null;
      open = home;
      // structuredClone hands out a copy, like a real network response.
      return structuredClone(home.data);
    },
    async createBudget({ name, backup, peopleOf, toAssign = false }) {
      if (!session) throw new UserFacingError("Sign in first");
      const sharedWith =
        peopleOf === undefined ? [] : homeOf(peopleOf, BUDGET_MESSAGES.notMember).otherMembers;
      checkBudgetRoom();
      checkHouseholdName(name);
      // A new budget's setup is to do, with the starter envelopes, as
      // create_household makes it (v0.70.0); `newBudgetSetup: false` makes
      // one as before v0.70.0. From a backup, setup is skipped.
      const data = backup
        ? fromBackup(name, backup, toAssign ? "assign" : "done")
        : emptyHousehold(name, newBudgetSetup ? "setup" : "done");
      if (!backup && newBudgetSetup)
        STARTER_ENVELOPES.forEach((starter, groupPosition) => {
          const groupId = id();
          data.groups.push({ id: groupId, name: starter.group, position: groupPosition });
          starter.envelopes.forEach((envelopeName, position) => {
            data.envelopes.push({
              id: id(),
              groupId,
              name: envelopeName,
              position,
              cardAccountId: null,
              due: null,
            });
          });
        });
      open = {
        data,
        role: "owner",
        otherMembers: sharedWith.map((m) => ({ ...m, role: "member" as const })),
        invites: [],
      };
      homes = [open, ...homes];
      return data.household.id;
    },
    async deleteBudget(householdId) {
      const home = homeOf(householdId, BUDGET_MESSAGES.notOwner);
      if (home.role !== "owner") throw new UserFacingError(BUDGET_MESSAGES.notOwner);
      homes = homes.filter((h) => h !== home);
      if (open === home) open = null;
    },
    async setSetupStep(householdId, step) {
      open = homeOf(householdId);
      budget().household.setupStep = step;
    },

    async renameHousehold(householdId, name) {
      const home = homeOf(householdId);
      checkHouseholdName(name);
      home.data.household.name = name;
    },

    async loadPeople(householdId) {
      return structuredClone(people(homeOf(householdId, BUDGET_MESSAGES.notMember)));
    },
    // Like the invite-household-member function: the database's checks, then
    // an email unless the address already has an account.
    async inviteMember(householdId, text) {
      const home = homeOf(householdId);
      const email = checkInvite(people(home), session!.userId, text);
      home.invites.push({ id: id(), email });
      return otherAccounts.has(email) ? "existingAccount" : "emailed";
    },
    async cancelInvite(inviteId) {
      const home = homes.find((h) => h.invites.some((i) => i.id === inviteId));
      if (home?.role !== "owner") throw new UserFacingError(BUDGET_MESSAGES.inviteNotFound);
      home.invites = home.invites.filter((i) => i.id !== inviteId);
    },
    async removeMember(householdId, userId) {
      const home = homeOf(householdId);
      if (home.role !== "owner")
        throw new UserFacingError("Only the budget's owner can remove people");
      if (!home.otherMembers.some((m) => m.userId === userId && m.role !== "owner")) {
        throw new UserFacingError("Member not found");
      }
      home.otherMembers = home.otherMembers.filter((m) => m.userId !== userId);
    },
    async leaveHousehold(householdId) {
      const home = homeOf(householdId, BUDGET_MESSAGES.notMember);
      if (home.role === "owner") throw new UserFacingError("The owner can't leave the budget");
      homes = homes.filter((h) => h !== home);
      if (open === home) open = null;
    },
    async incomingInvites() {
      if (!session) throw new UserFacingError("Sign in first");
      const email = normalizeEmail(session.email);
      return incoming
        .filter((i) => i.email === email)
        .map(({ id: inviteId, householdName, invitedBy }) => ({
          id: inviteId,
          householdName,
          invitedBy,
        }));
    },
    // Like accept_household_invite: joined next to the user's own. The
    // household joined starts empty here.
    async acceptInvite(inviteId) {
      if (!session) throw new UserFacingError("Sign in first");
      const invite = incoming.find(
        (i) => i.id === inviteId && i.email === normalizeEmail(session!.email),
      );
      if (!invite) throw new UserFacingError(BUDGET_MESSAGES.inviteNotFound);
      checkBudgetRoom();
      incoming = incoming.filter((i) => i !== invite);
      open = {
        data: emptyHousehold(invite.householdName),
        role: "member",
        otherMembers: [{ userId: id(), email: invite.invitedBy, role: "owner" }],
        invites: [],
      };
      homes = [open, ...homes];
      return open.data.household.id;
    },
    async declineInvite(inviteId) {
      if (!session) throw new UserFacingError("Sign in first");
      const before = incoming.length;
      incoming = incoming.filter(
        (i) => !(i.id === inviteId && i.email === normalizeEmail(session!.email)),
      );
      if (incoming.length === before) throw new UserFacingError(BUDGET_MESSAGES.inviteNotFound);
    },
    async addAccount(householdId, { onBudget = true, ...account }) {
      open = homeOf(householdId);
      const b = budget();
      // Like the database check: only a checking-type account can be off budget.
      if (!onBudget && account.type !== "checking") {
        throw new UserFacingError("Only a checking-type account can be a tracking account");
      }
      const accountId = id();
      b.accounts.push({
        id: accountId,
        ...account,
        onBudget,
        closedAt: null,
        importFormat: null,
      });
      // Like the database trigger: a card gets its payment envelope.
      if (account.type === "credit_card") {
        // Like the trigger: join the other cards' payment envelopes, wherever they are.
        const cardGroupId = b.envelopes.find((e) => e.cardAccountId)?.groupId;
        let group =
          b.groups.find((g) => g.id === cardGroupId) ??
          b.groups.find((g) => nameKey(g.name) === "credit card payments");
        if (!group) {
          group = { id: id(), name: "Credit card payments", position: nextPosition(b.groups) };
          b.groups.push(group);
        }
        const groupId = group.id;
        b.envelopes.push({
          id: id(),
          groupId,
          name: paymentEnvelopeName(account.name),
          position: nextPosition(b.envelopes.filter((e) => e.groupId === groupId)),
          cardAccountId: accountId,
          due: null,
        });
      }
    },
    async updateAccount(accountId, { name, openingBalance, openingDate }) {
      const b = budget();
      const account = b.accounts.find((a) => a.id === accountId);
      if (!account) throw new UserFacingError("Account not found");
      Object.assign(account, { name, openingBalance, openingDate });
      for (const envelope of b.envelopes) {
        if (envelope.cardAccountId === accountId) envelope.name = paymentEnvelopeName(name);
      }
    },
    async closeAccount(accountId) {
      const account = budget().accounts.find((a) => a.id === accountId);
      if (account) account.closedAt = new Date().toISOString();
    },

    // Like remove_setup_account.
    async removeSetupAccount(accountId) {
      const b = budget();
      if (!b.accounts.some((a) => a.id === accountId))
        throw new UserFacingError("Account not found");
      if (b.household.setupStep !== "setup") {
        throw new UserFacingError("An account can only be removed during setup; close it instead");
      }
      if (
        b.transactions.some((tx) => tx.accountId === accountId) ||
        b.incomeRules.some((r) => r.accountId === accountId) ||
        b.statements.some((s) => s.accountId === accountId)
      ) {
        throw new UserFacingError("It is still in use. Close it instead.");
      }
      const payment = b.envelopes.find((e) => e.cardAccountId === accountId);
      b.accounts = b.accounts.filter((a) => a.id !== accountId);
      if (payment) {
        b.envelopes = b.envelopes.filter((e) => e !== payment);
        b.envelopeMonths = b.envelopeMonths.filter((m) => m.envelopeId !== payment.id);
        if (!b.envelopes.some((e) => e.groupId === payment.groupId)) {
          b.groups = b.groups.filter((g) => g.id !== payment.groupId);
        }
      }
    },

    async addGroup(householdId, name, position) {
      open = homeOf(householdId);
      budget().groups.push({ id: id(), name, position });
    },
    async addEnvelope(householdId, groupId, name, position) {
      open = homeOf(householdId);
      budget().envelopes.push({
        id: id(),
        groupId,
        name,
        position,
        cardAccountId: null,
        due: null,
      });
    },
    async deleteEnvelope(envelopeId) {
      const b = budget();
      const card = b.envelopes.find((e) => e.id === envelopeId)?.cardAccountId;
      if (card && !b.accounts.find((a) => a.id === card)?.closedAt) {
        throw new UserFacingError(
          "A card's payment envelope cannot be deleted while the card is open",
        );
      }
      if (b.transactions.some((tx) => tx.allocations.some((a) => a.envelopeId === envelopeId))) {
        throw new UserFacingError("It is still in use. Move or delete what uses it first.");
      }
      b.envelopes = b.envelopes.filter((e) => e.id !== envelopeId);
      b.envelopeMonths = b.envelopeMonths.filter((r) => r.envelopeId !== envelopeId);
      b.goals = b.goals.filter((g) => g.envelopeId !== envelopeId);
    },
    async deleteGroup(groupId) {
      const b = budget();
      if (b.envelopes.some((e) => e.groupId === groupId)) {
        throw new UserFacingError("It is still in use. Move or delete what uses it first.");
      }
      b.groups = b.groups.filter((g) => g.id !== groupId);
    },
    async renameGroup(groupId, name) {
      const group = budget().groups.find((g) => g.id === groupId);
      if (!group) throw new UserFacingError("Group not found");
      group.name = name;
    },
    async renameEnvelope(envelopeId, name) {
      const envelope = budget().envelopes.find((e) => e.id === envelopeId);
      if (!envelope) throw new UserFacingError("Envelope not found");
      if (envelope.cardAccountId) {
        throw new UserFacingError(
          "A card's payment envelope is named after its card; rename the card instead",
        );
      }
      envelope.name = name;
    },
    async setDue(envelopeId, due) {
      const envelope = budget().envelopes.find((e) => e.id === envelopeId);
      if (!envelope) throw new UserFacingError("Envelope not found");
      envelope.due = checkDueRule(due) && structuredClone(due);
    },
    async moveEnvelope(envelopeId, groupId, position) {
      const b = budget();
      const envelope = b.envelopes.find((e) => e.id === envelopeId);
      if (!envelope) throw new UserFacingError("Envelope not found");
      if (!b.groups.some((g) => g.id === groupId)) throw new UserFacingError("Group not found");
      if (envelope.cardAccountId && envelope.groupId !== groupId) {
        throw new UserFacingError("A card's payment envelope stays in its group");
      }
      Object.assign(envelope, { groupId, position });
    },
    async reorderGroups(householdId, groupIds) {
      open = homeOf(householdId);
      reorder(budget().groups, groupIds, "The groups have changed; reload and try again");
    },
    async reorderEnvelopes(groupId, envelopeIds) {
      const siblings = budget().envelopes.filter((e) => e.groupId === groupId);
      reorder(siblings, envelopeIds, "The envelopes have changed; reload and try again");
    },

    async adjustEnvelopeMonth(envelopeId, month, change) {
      const record = envelopeMonth(envelopeId, month);
      record.assigned += change.assigned ?? 0;
      record.released += change.released ?? 0;
    },
    async moveBetweenEnvelopes(fromId, toId, month, amount) {
      if (amount <= 0) throw new UserFacingError("Amount must be positive");
      envelopeMonth(fromId, month).assigned -= amount;
      envelopeMonth(toId, month).assigned += amount;
    },
    async setPlanned(householdId, envelopeId, month, planned) {
      open = homeOf(householdId);
      envelopeMonth(envelopeId, month).planned = planned;
    },
    async setPlannedAmounts(householdId, month, rows) {
      open = homeOf(householdId);
      const b = budget();
      for (const row of rows) {
        if (!b.envelopes.some((e) => e.id === row.envelopeId)) {
          throw new UserFacingError("Envelope not found");
        }
        if (!Number.isSafeInteger(row.planned) || row.planned < 0) {
          throw new UserFacingError("Planned cannot be negative.");
        }
      }
      for (const row of rows) envelopeMonth(row.envelopeId, month).planned = row.planned;
    },
    async importEnvelopePlan(householdId, month, rows, expectedIncome) {
      open = homeOf(householdId);
      const b = budget();
      const byPosition = <T extends { position: number }>(items: T[]) =>
        items.toSorted((x, y) => x.position - y.position);
      // Like the database: a bad Expected income fails the whole import.
      if (expectedIncome !== undefined) checkExpectedIncome(month, expectedIncome);
      for (const row of rows) {
        let group = byPosition(b.groups).find((g) => nameKey(g.name) === nameKey(row.group));
        if (!group) {
          group = { id: id(), name: row.group.trim(), position: nextPosition(b.groups) };
          b.groups.push(group);
        }
        const siblings = b.envelopes.filter((e) => e.groupId === group.id);
        let envelope = byPosition(siblings).find((e) => nameKey(e.name) === nameKey(row.envelope));
        if (!envelope) {
          envelope = {
            id: id(),
            groupId: group.id,
            name: row.envelope.trim(),
            position: nextPosition(siblings),
            cardAccountId: null,
            due: null,
          };
          b.envelopes.push(envelope);
        }
        envelopeMonth(envelope.id, month).planned = row.planned;
      }
      if (expectedIncome !== undefined) setExpectedIncome(month, expectedIncome);
    },
    async setExpectedIncome(householdId, month, amount) {
      open = homeOf(householdId);
      setExpectedIncome(month, amount);
    },

    async saveTransaction(householdId, input) {
      open = homeOf(householdId);
      const b = budget();
      const lines = input.allocations;
      if (lines.some((a) => b.envelopes.find((e) => e.id === a.envelopeId)?.cardAccountId)) {
        throw new UserFacingError(
          "A card's payment envelope fills itself; choose another envelope",
        );
      }
      if (lines.some((a) => !b.envelopes.some((e) => e.id === a.envelopeId))) {
        throw new UserFacingError("Envelope not found");
      }
      if (lines.length > MAX_SPLIT_LINES) {
        throw new UserFacingError(`Split into at most ${MAX_SPLIT_LINES} envelopes`);
      }
      if (new Set(lines.map((a) => a.envelopeId)).size !== lines.length) {
        throw new UserFacingError("Each envelope can appear only once in a split");
      }
      if (input.isIncome && (input.amount <= 0 || lines.length > 0)) {
        throw new UserFacingError("Income is money coming in, without an envelope");
      }
      const account = b.accounts.find((a) => a.id === input.accountId);
      if (!account) throw new UserFacingError("Account not found");
      if (!account.onBudget && (lines.length > 0 || input.isIncome)) {
        throw new UserFacingError(TRACKING_ALONE);
      }
      const onCard = account.type === "credit_card";
      if (onCard && input.amount > 0 && (lines.length > 0 || input.isIncome)) {
        throw new UserFacingError(
          "A card credit lowers what you owe; it cannot go in an envelope or be Income",
        );
      }
      const onCardDebt = input.onCardDebt ?? false;
      if (onCardDebt && (!onCard || input.amount >= 0 || input.isIncome || lines.length > 0)) {
        throw new UserFacingError(CARD_DEBT_ONLY);
      }
      if (lines.some((a) => a.amount === 0 || Math.sign(a.amount) !== Math.sign(input.amount))) {
        throw new UserFacingError("Every line of a split goes the same way as the transaction");
      }
      const sum = lines.reduce((total, a) => total + a.amount, 0);
      if (lines.length > 0 && sum !== input.amount) {
        throw new UserFacingError(
          `Allocations (${sum}) must sum to the transaction amount (${input.amount})`,
        );
      }
      const previous = b.transactions.find((t) => t.id === input.id);
      if (previous?.voided) throw new UserFacingError("Transaction not found");
      const tagIds = tagIdsFor(input.tagIds, previous?.tagIds ?? []);
      if (input.id) releaseTransfer(input.id);
      const tx = {
        id: input.id ?? id(),
        accountId: input.accountId,
        date: input.date,
        amount: input.amount,
        payee: input.payee,
        memo: input.memo,
        isTransfer: false,
        isIncome: input.isIncome,
        onCardDebt,
        transferId: null,
        voided: false,
        allocations: lines.map((a) => ({ ...a })),
        importKey: previous?.importKey ?? null,
        reconciled: input.reconciled ?? previous?.reconciled ?? false,
        tagIds,
      };
      const index = b.transactions.findIndex((t) => t.id === tx.id);
      if (index >= 0) b.transactions[index] = tx;
      else b.transactions.unshift(tx);
      if (remembersPayee(tx, previous)) rememberPayee(budget(), tx.payee);
      b.transactions.sort((x, y) => y.date.localeCompare(x.date));
    },
    async importTransactions(accountId, format, rows) {
      const b = budget();
      const account = b.accounts.find((a) => a.id === accountId);
      if (!account) throw new UserFacingError("Account not found");
      if (account.closedAt) throw new UserFacingError("That account is closed");
      const keys = new Set(
        b.transactions.filter((t) => t.accountId === accountId).map((t) => t.importKey),
      );
      // Like the SQL function: every match must still fit, or nothing is saved.
      const matches = rows.flatMap((row) => {
        if (row.matchId === null) return [];
        const tx = b.transactions.find((t) => t.id === row.matchId);
        const fits =
          tx?.accountId === accountId &&
          tx.importKey === null &&
          !tx.voided &&
          tx.amount === row.amount &&
          !keys.has(row.importKey);
        if (!fits) throw new UserFacingError(MATCH_CHANGED);
        return [{ tx, importKey: row.importKey }];
      });
      if (new Set(matches.map((m) => m.tx)).size !== matches.length) {
        throw new UserFacingError(MATCH_CHANGED);
      }
      for (const { tx, importKey } of matches) {
        tx.importKey = importKey;
        // By its own date, which it keeps. One already reconciled stays so.
        tx.reconciled ||= reconciledByImport(b, accountId, tx.date);
        keys.add(importKey);
      }
      let added = matches.length;
      for (const row of rows) {
        if (row.matchId !== null || keys.has(row.importKey)) continue;
        keys.add(row.importKey);
        b.transactions.push({
          id: id(),
          accountId,
          date: row.date,
          amount: row.amount,
          payee: row.payee,
          memo: row.memo,
          isTransfer: false,
          isIncome:
            row.isIncome && row.amount > 0 && account.type !== "credit_card" && account.onBudget,
          onCardDebt: false,
          transferId: null,
          voided: false,
          allocations: [],
          importKey: row.importKey,
          reconciled: reconciledByImport(b, accountId, row.date),
          tagIds: [],
        });
        added++;
      }
      b.transactions.sort((x, y) => y.date.localeCompare(x.date));
      account.importFormat = structuredClone(format);
      return added;
    },
    async setGoal(householdId, envelopeId, goal) {
      open = homeOf(householdId);
      const b = budget();
      const clean = checkGoalDetails(goal);
      checkGoalEnvelope(b.envelopes, envelopeId);
      const active = b.goals.find((g) => g.envelopeId === envelopeId && g.archivedAt === null);
      const next = { ...clean, id: active?.id ?? id(), envelopeId, archivedAt: null };
      b.goals = active ? b.goals.map((g) => (g === active ? next : g)) : [...b.goals, next];
    },
    async archiveGoal(goalId) {
      const goal = budget().goals.find((g) => g.id === goalId && g.archivedAt === null);
      if (!goal) throw new UserFacingError("Goal not found");
      goal.archivedAt = new Date().toISOString();
    },
    async deleteGoal(goalId) {
      const b = budget();
      b.goals = b.goals.filter((g) => g.id !== goalId);
    },
    async addTag(householdId, tag) {
      open = homeOf(householdId);
      const tagId = id();
      budget().tags.push({ id: tagId, ...checkTag(tag) });
      return tagId;
    },
    async updateTag(tagId, tag) {
      const existing = budget().tags.find((t) => t.id === tagId);
      if (!existing) throw new UserFacingError("Tag not found");
      Object.assign(existing, checkTag(tag, tagId));
    },
    async renamePayee(payeeId, name) {
      const b = budget();
      const clean = cleanPayeeName(name);
      const payee = b.payees.find((p) => p.id === payeeId);
      if (!payee) throw new UserFacingError("Payee not found");
      const old = payeeKey(payee.name);
      // Like rename_payee: another payee with the name stays, and this one goes.
      const keep = findPayee(b.payees, clean, payeeId) ?? payee;
      b.payees = b.payees.filter((p) => p === keep || p !== payee);
      keep.name = clean;
      for (const tx of b.transactions) {
        const key = payeeKey(tx.payee);
        if (key === old || key === payeeKey(clean)) tx.payee = clean;
      }
    },
    async mergePayees(payeeIds, name) {
      const b = budget();
      // Like merge_payees; transactions are changed in place.
      const merge = planPayeeMerge(b.payees, payeeIds, name);
      const after = applyPayeeMerge(merge, b.payees, b.transactions);
      b.payees = after.payees;
      after.transactions.forEach((t, i) => (b.transactions[i]!.payee = t.payee));
    },
    async deletePayee(payeeId) {
      const b = budget();
      b.payees = b.payees.filter((p) => p.id !== payeeId);
    },
    async deleteTag(tagId) {
      const b = budget();
      b.tags = b.tags.filter((t) => t.id !== tagId);
      for (const tx of b.transactions) tx.tagIds = tx.tagIds.filter((t) => t !== tagId);
    },
    async tagTransactions(transactionIds, tagId, on) {
      if (transactionIds.length > 2000) {
        throw new UserFacingError("Tag at most 2000 transactions at once");
      }
      if (!budget().tags.some((t) => t.id === tagId)) throw new UserFacingError("Tag not found");
      let changed = 0;
      for (const tx of budget().transactions) {
        if (!transactionIds.includes(tx.id) || tx.tagIds.includes(tagId) === on) continue;
        if (on && tx.tagIds.length >= MAX_TAGS_PER_TRANSACTION) continue;
        tx.tagIds = on ? [...tx.tagIds, tagId] : tx.tagIds.filter((t) => t !== tagId);
        changed++;
      }
      return changed;
    },

    async addIncomeRule(householdId, rule) {
      open = homeOf(householdId);
      budget().incomeRules.push({ id: id(), ...rule });
    },
    async deleteIncomeRule(ruleId) {
      const b = budget();
      b.incomeRules = b.incomeRules.filter((r) => r.id !== ruleId);
    },
    async markIncome(transactionIds) {
      let marked = 0;
      // Cards and tracking accounts never have Income.
      const canBeIncome = new Set(
        budget()
          .accounts.filter((a) => a.type !== "credit_card" && a.onBudget)
          .map((a) => a.id),
      );
      for (const tx of budget().transactions) {
        if (
          transactionIds.includes(tx.id) &&
          canBeIncome.has(tx.accountId) &&
          tx.amount > 0 &&
          !tx.isTransfer &&
          !tx.isIncome &&
          !tx.voided &&
          tx.allocations.length === 0
        ) {
          tx.isIncome = true;
          marked++;
        }
      }
      return marked;
    },
    async setReconciled(transactionIds, reconciled) {
      if (transactionIds.length > 2000) {
        throw new UserFacingError("Reconcile at most 2000 transactions at once");
      }
      let changed = 0;
      for (const tx of budget().transactions) {
        if (transactionIds.includes(tx.id) && tx.reconciled !== reconciled) {
          tx.reconciled = reconciled;
          changed++;
        }
      }
      return changed;
    },
    async finishStatement(accountId, endDate, balance, transactionIds) {
      const b = budget();
      const problem = finishProblem(b, accountId, endDate, balance, transactionIds);
      if (problem) throw new UserFacingError(problem);
      const ids = new Set(transactionIds);
      for (const tx of b.transactions) if (ids.has(tx.id)) tx.reconciled = true;
      const statementId = id();
      b.statements.push({ id: statementId, accountId, endDate, balance });
      return statementId;
    },
    async undoStatement(statementId) {
      const b = budget();
      const statement = b.statements.find((s) => s.id === statementId);
      if (!statement) throw new UserFacingError(STATEMENT_MESSAGES.notFound);
      if (b.accounts.find((a) => a.id === statement.accountId)?.closedAt) {
        throw new UserFacingError(STATEMENT_MESSAGES.closed);
      }
      if (
        b.statements.some(
          (s) => s.accountId === statement.accountId && s.endDate > statement.endDate,
        )
      ) {
        throw new UserFacingError(STATEMENT_MESSAGES.notLatest);
      }
      b.statements = b.statements.filter((s) => s !== statement);
    },
    async saveTransfer(input) {
      const b = budget();
      const [first, second] = input.sides;
      const accounts = input.sides.map((side) =>
        b.accounts.find((a) => a.id === side.accountId && !a.closedAt),
      );
      if (accounts.some((a) => !a)) throw new UserFacingError("Account not found or closed");
      if (accounts.some((a) => !a!.onBudget)) throw new UserFacingError(TRACKING_ALONE);
      if (first.accountId === second.accountId || first.amount + second.amount !== 0) {
        throw new UserFacingError(
          "A transfer needs two sides in different accounts that cancel out",
        );
      }
      const sideTags = input.sides.map((side) =>
        tagIdsFor(side.tagIds, b.transactions.find((t) => t.id === side.id)?.tagIds ?? []),
      );
      const transferId = input.transferId ?? id();
      const ids = input.sides.map((side) => side.id).filter(Boolean);
      if (b.transactions.some((t) => ids.includes(t.id) && t.voided)) {
        throw new UserFacingError("Transaction not found");
      }
      if (
        b.transactions.some(
          (t) => ids.includes(t.id) && t.transferId && t.transferId !== transferId,
        )
      ) {
        throw new UserFacingError("That transaction is already part of another transfer");
      }
      // Sides this transfer had that it no longer has.
      for (const old of b.transactions.filter(
        (t) => t.transferId === transferId && !ids.includes(t.id),
      )) {
        release(old);
      }
      for (const [index, side] of input.sides.entries()) {
        const existing = side.id ? b.transactions.find((t) => t.id === side.id) : undefined;
        if (side.id && !existing) throw new UserFacingError("Transaction not found");
        const tx = {
          id: side.id ?? id(),
          accountId: side.accountId,
          date: side.date,
          amount: side.amount,
          payee: side.payee,
          memo: side.memo,
          isTransfer: true,
          isIncome: false,
          // Like the SQL trigger: a transfer is never on card debt.
          onCardDebt: false,
          transferId,
          voided: false,
          allocations: [],
          importKey: existing?.importKey ?? null,
          reconciled: side.reconciled ?? existing?.reconciled ?? false,
          tagIds: sideTags[index]!,
        };
        if (existing) Object.assign(existing, tx);
        else b.transactions.push(tx);
      }
      b.transactions.sort((x, y) => y.date.localeCompare(x.date));
    },
    async deleteTransaction(transactionId) {
      releaseTransfer(transactionId);
      removeTransactions(new Set([transactionId]));
    },
    async deleteTransactions(transactionIds) {
      const doomed = new Set(batchOf(transactionIds).map((t) => t.id));
      removeTransactions(doomed);
      return doomed.size;
    },
    async moveTransactions(transactionIds, accountId) {
      const b = budget();
      const txs = batchOf(transactionIds);
      const target = b.accounts.find((a) => a.id === accountId && !a.closedAt);
      const kinds = new Set(
        txs.map((t) => {
          const a = b.accounts.find((x) => x.id === t.accountId)!;
          return `${a.type}|${a.onBudget}`;
        }),
      );
      if (!target || kinds.size > 1 || !kinds.has(`${target.type}|${target.onBudget}`)) {
        throw new UserFacingError(BATCH_MESSAGES.moveTarget);
      }
      if (txs.some((t) => t.importKey !== null)) throw new UserFacingError(BATCH_MESSAGES.imported);
      if (txs.some((t) => t.date < target.openingDate)) {
        throw new UserFacingError(BATCH_MESSAGES.beforeOpening);
      }
      const moving = txs.filter((t) => t.accountId !== accountId);
      moving.forEach((t) => (t.accountId = accountId));
      return moving.length;
    },
    async redateTransactions(transactionIds, date) {
      const b = budget();
      const txs = batchOf(transactionIds);
      if (txs.some((t) => date < b.accounts.find((a) => a.id === t.accountId)!.openingDate)) {
        throw new UserFacingError(BATCH_MESSAGES.beforeOpening);
      }
      const changing = txs.filter((t) => t.date !== date);
      changing.forEach((t) => (t.date = date));
      b.transactions.sort((x, y) => y.date.localeCompare(x.date));
      return changing.length;
    },
    async setTransactionsEnvelope(transactionIds, envelopeId) {
      const b = budget();
      const txs = batchOf(transactionIds);
      const envelope = b.envelopes.find((e) => e.id === envelopeId);
      if (!envelope) throw new UserFacingError("Envelope not found");
      if (
        txs.some(
          (t) =>
            t.isIncome ||
            t.onCardDebt ||
            (t.amount > 0 && b.accounts.find((a) => a.id === t.accountId)?.type === "credit_card"),
        )
      ) {
        throw new UserFacingError(BATCH_MESSAGES.envelopeOnly);
      }
      // As the allocation triggers: never a card's payment envelope or a tracking account.
      if (envelope.cardAccountId) {
        throw new UserFacingError(
          "A card's payment envelope fills itself; choose another envelope",
        );
      }
      if (txs.some((t) => !b.accounts.find((a) => a.id === t.accountId)?.onBudget)) {
        throw new UserFacingError(TRACKING_ALONE);
      }
      const changing = txs.filter(
        (t) => !(t.allocations.length === 1 && t.allocations[0]!.envelopeId === envelopeId),
      );
      changing.forEach((t) => (t.allocations = [{ envelopeId, amount: t.amount }]));
      return changing.length;
    },
    async setTransactionsPayee(transactionIds, payee) {
      const name = cleanPayee(payee);
      if (name.length < 1 || name.length > MAX_PAYEE_LENGTH) {
        throw new UserFacingError(BATCH_MESSAGES.payeeName);
      }
      if (transactionIds.length > MAX_BATCH) throw new UserFacingError(BATCH_MESSAGES.tooMany);
      const b = budget();
      const unique = new Set(transactionIds);
      const txs = b.transactions.filter((t) => unique.has(t.id));
      if (txs.length !== unique.size) throw new UserFacingError(BATCH_MESSAGES.notFound);
      if (txs.some((t) => b.accounts.find((a) => a.id === t.accountId)?.closedAt)) {
        throw new UserFacingError(BATCH_MESSAGES.closed);
      }
      const changing = txs.filter((t) => t.payee !== name);
      for (const t of changing) {
        const previous = { payee: t.payee };
        t.payee = name;
        if (remembersPayee(t, previous)) rememberPayee(budget(), name);
      }
      return changing.length;
    },
    async mergeTransactions(transactionIds) {
      const b = budget();
      const unique = new Set(transactionIds);
      const txs = b.transactions.filter((t) => unique.has(t.id) && !t.voided);
      if (unique.size >= 2 && txs.length !== unique.size) {
        throw new UserFacingError(MERGE_MESSAGES.notFound);
      }
      const plan = planMerge(b.accounts, txs);
      if (!plan.ok) throw new UserFacingError(plan.reason);
      const kept = b.transactions.find((t) => t.id === plan.keep.id)!;
      const previous = { payee: kept.payee };
      Object.assign(kept, plan.merged);
      if (remembersPayee(kept, previous)) rememberPayee(budget(), kept.payee);
      for (const tx of plan.voided) {
        Object.assign(
          b.transactions.find((t) => t.id === tx.id)!,
          voidedCopy(tx),
        );
      }
      return kept.id;
    },

    // The memory store keeps no created_at or source: an import key stands
    // for "came from a bank file", as in `release` above.
    async exportBackup(householdId) {
      const b = homeOf(householdId, BUDGET_MESSAGES.notMember).data;
      return {
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        exported_at: new Date().toISOString(),
        app_version: APP_VERSION,
        household: { name: b.household.name },
        accounts: b.accounts.map((a) => ({
          id: a.id,
          name: a.name,
          type: a.type,
          opening_balance: a.openingBalance,
          opening_date: a.openingDate,
          on_budget: a.onBudget,
          closed_at: a.closedAt,
          import_format: a.importFormat && structuredClone(a.importFormat),
          created_at: null,
        })),
        category_groups: b.groups.map((g) => ({ ...g, created_at: null })),
        categories: b.envelopes.map((e) => ({
          id: e.id,
          group_id: e.groupId,
          name: e.name,
          position: e.position,
          card_account_id: e.cardAccountId,
          ...dueColumns(e.due),
          created_at: null,
        })),
        category_months: b.envelopeMonths.map((m) => ({
          category_id: m.envelopeId,
          month: m.month,
          assigned: m.assigned,
          released: m.released,
          planned: m.planned,
        })),
        transactions: b.transactions.map((t) => ({
          id: t.id,
          account_id: t.accountId,
          date: t.date,
          amount: t.amount,
          payee: t.payee,
          memo: t.memo,
          is_transfer: t.isTransfer,
          is_income: t.isIncome,
          on_card_debt: t.onCardDebt,
          transfer_id: t.transferId,
          voided: t.voided,
          import_key: t.importKey,
          reconciled: t.reconciled,
          source: t.importKey === null ? ("manual" as const) : ("csv" as const),
          created_at: null,
        })),
        transaction_allocations: b.transactions.flatMap((t) =>
          t.allocations.map((a) => ({
            transaction_id: t.id,
            category_id: a.envelopeId,
            amount: a.amount,
          })),
        ),
        income_rules: b.incomeRules.map((r) => ({
          pattern: r.pattern,
          account_id: r.accountId,
          created_at: null,
        })),
        tags: b.tags.map((t) => ({ id: t.id, name: t.name, color: t.color, created_at: null })),
        transaction_tags: b.transactions.flatMap((t) =>
          t.tagIds.map((tagId) => ({ transaction_id: t.id, tag_id: tagId })),
        ),
        envelope_goals: b.goals.map((g) => ({
          category_id: g.envelopeId,
          ...goalColumns(g),
          archived_at: g.archivedAt,
          created_at: null,
        })),
        payees: b.payees.map((p) => ({ name: p.name, created_at: null })),
        month_plans: b.monthPlans.map((m) => ({
          month: m.month,
          expected_income: m.expectedIncome,
        })),
        account_statements: b.statements.map((s) => ({
          account_id: s.accountId,
          end_date: s.endDate,
          balance: s.balance,
          created_at: null,
        })),
      };
    },
    async sendFeedback(message) {
      // Like the send-feedback function: signed in, and a message it accepts.
      if (!session) throw new UserFacingError("Sign in to send feedback.");
      cleanFeedback(message);
    },
  };
}
