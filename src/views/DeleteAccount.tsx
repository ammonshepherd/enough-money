import { useState } from "react";
import { useAsyncAction } from "../controllers/useAsyncAction";
import { downloadBackup } from "../controllers/useBackup";
import type { Budget } from "../controllers/useBudget";
import { useDeleteAccountPage, type DeleteAccount } from "../controllers/useDeleteAccount";
import { DELETE, type AccountBudget, type BudgetPlan } from "../models/deleteAccount";
import { ErrorMessage } from "./components";
import { PasswordField } from "./SignInSettings";

/** Its button ends a long page, so the form is brought into sight from its top. */
const showFromTop = (section: HTMLElement | null) => section?.scrollIntoView({ block: "start" });

/**
 * Delete account (v0.79.0, docs/proposals/delete-account.md): what happens to
 * each budget, the name of each one deleted, then the password. Opened from
 * Manage → Account Info and, without a budget, from Name your budget.
 */
export function DeleteAccountForm({
  budget,
  onDelete,
  onCancel,
}: {
  budget: Budget;
  onDelete: DeleteAccount;
  onCancel: () => void;
}) {
  const page = useDeleteAccountPage(budget);
  const [password, setPassword] = useState("");
  const remove = useAsyncAction(onDelete);
  const { choices } = page;
  const ready = choices !== null && password !== "";

  return (
    <section className="list-card" aria-labelledby="delete-account-title" ref={showFromTop}>
      <div className="section-heading">
        <h2 id="delete-account-title">Delete account</h2>
      </div>
      <p className="budget-note">
        Your sign-in, and everything you have here, is deleted for good. This can’t be undone.
      </p>
      <form
        className="form delete-account"
        aria-labelledby="delete-account-title"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready && !remove.pending) void remove.run(password, choices);
        }}
      >
        {page.budgets === null && !page.error && (
          <p className="loading-message">Loading your budgets...</p>
        )}
        <ErrorMessage error={page.error} />
        {page.budgets?.map((b) => (
          <BudgetFate
            key={b.id}
            budget={budget}
            mine={b}
            plan={page.planOf(b)}
            onChange={(change) => {
              page.setPlan(b, change);
              remove.clearError();
            }}
          />
        ))}
        <PasswordField
          label="Your password"
          autoComplete="current-password"
          value={password}
          onChange={(text) => {
            setPassword(text);
            remove.clearError();
          }}
        />
        <div className="button-row">
          <button className="text-button danger" type="submit" disabled={!ready || remove.pending}>
            {remove.pending ? "Deleting..." : "Delete my account for good"}
          </button>
          <button
            className="secondary-button"
            type="button"
            disabled={remove.pending}
            onClick={onCancel}
          >
            Cancel
          </button>
        </div>
        <ErrorMessage error={remove.error} />
      </form>
    </section>
  );
}

/** One budget: what happens to it, or the choice. */
function BudgetFate({
  budget,
  mine,
  plan,
  onChange,
}: {
  budget: Budget;
  mine: AccountBudget;
  plan: BudgetPlan;
  onChange: (change: Partial<BudgetPlan>) => void;
}) {
  const save = useAsyncAction(() => downloadBackup(budget, mine.id));
  const emails = mine.others.map((m) => m.email || "a former account").join(", ");

  if (mine.role !== "owner") {
    const owner = mine.others.find((m) => m.role === "owner")?.email;
    return (
      <div className="delete-budget">
        <strong>{mine.name}</strong>
        <small>
          {owner ? `Shared by ${owner}. ` : ""}You leave it, and it stays for the others.
        </small>
      </div>
    );
  }
  return (
    <fieldset className="delete-budget">
      <legend>{mine.name}</legend>
      <small>
        {mine.others.length ? `Yours, shared with ${emails}.` : "Only you. It is deleted."}
      </small>
      {mine.others.length > 0 && (
        <>
          {mine.others.map((member) => (
            <Choice
              key={member.userId}
              group={mine.id}
              label={`Give it to ${member.email || "a former account"}`}
              checked={plan.fate === member.userId}
              onChoose={() => onChange({ fate: member.userId })}
            />
          ))}
          <Choice
            group={mine.id}
            label="Delete it for everyone"
            checked={plan.fate === DELETE}
            onChoose={() => onChange({ fate: DELETE })}
          />
        </>
      )}
      {plan.fate === DELETE && (
        <>
          <button
            className="secondary-button"
            type="button"
            disabled={save.pending}
            onClick={() => void save.run()}
          >
            Save a backup
          </button>
          <ErrorMessage error={save.error} />
          <label className="field">
            Type “{mine.name}” to delete it
            <input
              value={plan.typed}
              autoComplete="off"
              onChange={(e) => onChange({ typed: e.target.value })}
            />
          </label>
        </>
      )}
    </fieldset>
  );
}

function Choice({
  group,
  label,
  checked,
  onChoose,
}: {
  group: string;
  label: string;
  checked: boolean;
  onChoose: () => void;
}) {
  return (
    <label className="delete-choice">
      <input type="radio" name={`fate-${group}`} checked={checked} onChange={onChoose} />
      <span>{label}</span>
    </label>
  );
}

/** The last screen, in place of Sign in, once the account is gone. */
export function AccountDeletedPage({
  backupsBy,
  onDone,
}: {
  backupsBy: string;
  onDone: () => void;
}) {
  return (
    <section className="page-view stack" aria-labelledby="account-deleted-title">
      <header className="page-heading">
        <h1 id="account-deleted-title">Your account is deleted</h1>
        <p>Your sign-in and your settings on this device are gone.</p>
      </header>
      <div className="list-card form account-deleted">
        <p>
          If you deleted a budget, its encrypted backup copies are gone by{" "}
          <strong>{backupsBy}</strong>.
        </p>
        <p>Backup files you saved yourself are still where you saved them.</p>
        <button className="primary-button" type="button" onClick={onDone}>
          Done
        </button>
      </div>
    </section>
  );
}
