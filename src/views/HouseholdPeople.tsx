import { useState, type FormEvent } from "react";
import { useAsyncAction } from "../controllers/useAsyncAction";
import type { Budget } from "../controllers/useBudget";
import { useHouseholdPeople, useIncomingInvites } from "../controllers/useHouseholdPeople";
import { replaceEnvelopesQuestion } from "../models/backup";
import { MAX_HOUSEHOLD_PEOPLE } from "../models/household";
import type { BudgetData } from "../models/types";
import { ErrorMessage } from "./components";

/**
 * Manage → Household's people (v0.60.0): who shares the budget, the emails
 * invited, and (for the owner) the Invite someone form. A member may leave.
 */
export function HouseholdPeople({
  budget,
  data,
  userId,
}: {
  budget: Budget;
  data: BudgetData;
  userId: string;
}) {
  const page = useHouseholdPeople(budget, data, userId);
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const invite = useAsyncAction(page.invite);
  const cancel = useAsyncAction(page.cancelInvite);
  const remove = useAsyncAction(page.removeMember);
  const leave = useAsyncAction(page.leave);
  const { people } = page;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const result = await invite.run(email);
    if (result.ok) {
      setEmail("");
      setSent(result.value);
    }
  };

  return (
    <section className="list-card" aria-labelledby="people-title">
      <div className="section-heading">
        <h2 id="people-title">People</h2>
        {people && (
          <span className="section-count">
            {people.members.length} of {MAX_HOUSEHOLD_PEOPLE}
          </span>
        )}
      </div>
      <p className="empty-state">
        Everyone in the household sees and changes the same budget. Up to {MAX_HOUSEHOLD_PEOPLE}{" "}
        people, counting invites.
      </p>
      <ErrorMessage error={page.loadError} />

      {people && (
        <ul className="item-list" aria-label="Members">
          {people.members.map((member) => (
            <li className="item" key={member.userId}>
              <span className="item-title">
                {member.email || "A former account"}
                {member.userId === userId && " (you)"}
              </span>
              {page.owner && member.role !== "owner" && (
                <button
                  className="text-button danger"
                  type="button"
                  disabled={remove.pending}
                  onClick={() => {
                    if (
                      window.confirm(
                        `Remove ${member.email} from ${data.household.name}? They will no longer see its budget.`,
                      )
                    ) {
                      void remove.run(member.userId);
                    }
                  }}
                >
                  Remove
                </button>
              )}
              <span className="item-detail">{member.role === "owner" ? "Owner" : "Member"}</span>
            </li>
          ))}
          {people.invites.map((pending) => (
            <li className="item" key={pending.id}>
              <span className="item-title">{pending.email}</span>
              {page.owner && (
                <button
                  className="text-button danger"
                  type="button"
                  disabled={cancel.pending}
                  onClick={() => void cancel.run(pending.id)}
                >
                  Cancel invite
                </button>
              )}
              <span className="item-detail">Invited, not joined yet</span>
            </li>
          ))}
        </ul>
      )}
      <ErrorMessage error={remove.error ?? cancel.error} />

      {people && page.owner && (
        <form className="form" onSubmit={submit} aria-label="Invite someone">
          <label className="field">
            Invite someone by email
            <input
              type="email"
              inputMode="email"
              autoComplete="off"
              value={email}
              placeholder="name@example.com"
              disabled={page.placesLeft === 0}
              onChange={(e) => {
                setEmail(e.target.value);
                setSent(null);
                invite.clearError();
              }}
            />
          </label>
          <button
            className="primary-button"
            type="submit"
            disabled={invite.pending || page.placesLeft === 0}
          >
            {invite.pending ? "Sending..." : "Send invite"}
          </button>
          <p className="feedback-status" role="status">
            {page.placesLeft === 0
              ? `The household is full: ${MAX_HOUSEHOLD_PEOPLE} people, counting invites.`
              : sent}
          </p>
          <ErrorMessage error={invite.error} />
        </form>
      )}

      {people && !page.owner && (
        <div className="form-actions">
          <button
            className="text-button danger"
            type="button"
            disabled={leave.pending}
            onClick={() => {
              if (
                window.confirm(
                  `Leave ${data.household.name}? You will no longer see its budget, and you can start your own household.`,
                )
              ) {
                void leave.run();
              }
            }}
          >
            Leave household
          </button>
          <ErrorMessage error={leave.error} />
        </div>
      )}
    </section>
  );
}

/**
 * Invites to the signed-in user, with Join and Decline: on Manage →
 * Household and on the Create household page. Nothing shows without one.
 */
export function IncomingInvites({
  budget,
  data,
}: {
  budget: Budget;
  /** The user's own household, if any: joining replaces it. */
  data: BudgetData | null;
}) {
  const hasHousehold = data !== null;
  const incoming = useIncomingInvites(budget);
  const join = useAsyncAction(incoming.accept);
  const decline = useAsyncAction(incoming.decline);
  if (incoming.invites.length === 0) return null;

  return (
    <section className="list-card" aria-labelledby="incoming-title">
      <div className="section-heading">
        <h2 id="incoming-title">Invites to you</h2>
      </div>
      {hasHousehold && (
        <p className="empty-state">
          Joining swaps your household for theirs, so it works only while yours has no accounts,
          transactions or other budget data beyond envelopes, and nobody else in it. Its envelopes
          are deleted.
        </p>
      )}
      <ul className="item-list" aria-label="Invites to you">
        {incoming.invites.map((invite) => (
          <li className="item" key={invite.id}>
            <span className="item-title">Join {invite.householdName}</span>
            <span className="invite-actions">
              <button
                className="primary-button"
                type="button"
                disabled={join.pending || decline.pending}
                onClick={() => {
                  // Envelopes (the starter ones, v0.70.0) go with it: ask.
                  const question = data && replaceEnvelopesQuestion(data, "join");
                  if (question && !window.confirm(question)) return;
                  void join.run(invite.id);
                }}
              >
                Join
              </button>
              <button
                className="text-button"
                type="button"
                disabled={join.pending || decline.pending}
                onClick={() => void decline.run(invite.id)}
              >
                Decline
              </button>
            </span>
            <span className="item-detail">
              {invite.invitedBy ? `Invited by ${invite.invitedBy}` : "Invited"}
            </span>
          </li>
        ))}
      </ul>
      <ErrorMessage error={join.error ?? decline.error} />
    </section>
  );
}
