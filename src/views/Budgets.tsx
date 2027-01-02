import { useState, type FormEvent } from "react";
import { useAsyncAction } from "../controllers/useAsyncAction";
import { useBackup } from "../controllers/useBackup";
import type { Budget } from "../controllers/useBudget";
import { useBudgets, useOtherPeople } from "../controllers/useBudgets";
import { useHousehold } from "../controllers/useHousehold";
import { sharedText, type BudgetSummary } from "../models/household";
import type { BudgetData } from "../models/types";
import { ErrorMessage } from "./components";
import { HouseholdPeople, IncomingInvites } from "./HouseholdPeople";
import { CheckIcon } from "./icons";
import { NewBudget } from "./NewBudget";

/**
 * Manage → Budgets (v0.77.0; Household before): the user's budgets to open
 * or add to, then the open one's name, people and Delete. New budget takes
 * the page's place while it is open.
 */
export function BudgetsPage({
  budget,
  data,
  budgets,
  userId,
  closeSheet,
}: {
  budget: Budget;
  data: BudgetData;
  budgets: BudgetSummary[];
  userId: string;
  /** On a phone, closes the option's sheet. */
  closeSheet?: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const household = useHousehold(budget, data);
  const mine = budgets.find((b) => b.id === data.household.id);

  if (adding) {
    return (
      <NewBudget
        budget={budget}
        data={data}
        budgets={budgets}
        userId={userId}
        onCancel={() => setAdding(false)}
      />
    );
  }
  return (
    <div className="stack">
      <BudgetList budget={budget} data={data} budgets={budgets} onAdd={() => setAdding(true)} />
      <IncomingInvites budget={budget} />
      <section className="list-card" aria-labelledby="this-budget-title">
        <div className="section-heading">
          <h2 id="this-budget-title">This budget</h2>
        </div>
        <RenameBudget name={household.name} onSave={household.rename} onDone={closeSheet} />
      </section>
      <HouseholdPeople budget={budget} data={data} userId={userId} />
      {mine?.role === "owner" && <DeleteBudget budget={budget} data={data} userId={userId} />}
    </div>
  );
}

function BudgetList({
  budget,
  data,
  budgets,
  onAdd,
}: {
  budget: Budget;
  data: BudgetData;
  budgets: BudgetSummary[];
  onAdd: () => void;
}) {
  const actions = useBudgets(budget, data);
  const open = useAsyncAction(actions.open);
  return (
    <section className="list-card" aria-labelledby="budgets-title">
      <div className="section-heading">
        <h2 id="budgets-title">Your budgets</h2>
      </div>
      <ul className="item-list" aria-labelledby="budgets-title">
        {budgets.map((b) => {
          const current = b.id === data.household.id;
          return (
            <li key={b.id}>
              <button
                className="item item-button budget-row"
                type="button"
                aria-current={current ? "true" : undefined}
                disabled={open.pending}
                onClick={() => {
                  if (!current) void open.run(b.id, `Opened ${b.name}`);
                }}
              >
                <span className="budget-row-mark" aria-hidden="true">
                  {current && <CheckIcon />}
                </span>
                <span className="item-title">{b.name}</span>
                <span className="budget-row-state">{current ? "Open" : "›"}</span>
                <span className="item-detail">{sharedText(b.people)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <button className="primary-button" type="button" onClick={onAdd}>
        + New budget
      </button>
      <ErrorMessage error={open.error} />
    </section>
  );
}

/**
 * The open budget's name in a form. In the phone's sheet, saving or Cancel
 * closes it (`onDone`); beside the desktop list, saving says so and Cancel
 * puts the name back.
 */
function RenameBudget({
  name: current,
  onSave,
  onDone,
}: {
  name: string;
  onSave: (name: string) => Promise<void>;
  onDone?: () => void;
}) {
  const [name, setName] = useState(current);
  const [saved, setSaved] = useState(false);
  const save = useAsyncAction(onSave);
  const cancel = () => {
    if (onDone) onDone();
    else {
      setName(current);
      setSaved(false);
      save.clearError();
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!(await save.run(name)).ok) return;
    if (onDone) onDone();
    else setSaved(true);
  };

  return (
    <form className="form" onSubmit={submit} aria-label="Rename budget">
      <label className="field">
        Budget name
        <input
          value={name}
          maxLength={100}
          onChange={(e) => {
            setName(e.target.value);
            setSaved(false);
            save.clearError();
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !onDone) {
              e.preventDefault();
              cancel();
            }
          }}
        />
      </label>
      <div className="button-row">
        <button className="primary-button" type="submit" disabled={save.pending}>
          Save
        </button>
        <button className="secondary-button" type="button" onClick={cancel}>
          Cancel
        </button>
      </div>
      <p className="feedback-status" role="status">
        {saved && "The budget’s name was saved."}
      </p>
      <ErrorMessage error={save.error} />
    </form>
  );
}

/** The owner deletes the open budget, by typing its name. */
function DeleteBudget({
  budget,
  data,
  userId,
}: {
  budget: Budget;
  data: BudgetData;
  userId: string;
}) {
  const { name } = data.household;
  const [asking, setAsking] = useState(false);
  const [typed, setTyped] = useState("");
  const others = useOtherPeople(budget, data, userId);
  const backup = useBackup(budget, data);
  const exportAll = useAsyncAction(backup.exportAll);
  const remove = useAsyncAction(useBudgets(budget, data).remove);
  const matches = typed.trim() === name.trim();

  if (!asking) {
    return (
      <div className="button-row">
        <button className="text-button danger" type="button" onClick={() => setAsking(true)}>
          Delete this budget…
        </button>
      </div>
    );
  }
  return (
    <section className="list-card" aria-labelledby="delete-budget-title">
      <div className="section-heading">
        <h2 id="delete-budget-title">Delete this budget</h2>
      </div>
      <p className="budget-note">
        {name} is deleted for good, with its accounts, envelopes and transactions. This can’t be
        undone, so save a backup first.
        {others.length > 0 && ` ${others.map((m) => m.email).join(", ")} will lose it too.`}
      </p>
      <form
        className="form"
        aria-labelledby="delete-budget-title"
        onSubmit={(event) => {
          event.preventDefault();
          if (matches && !remove.pending) void remove.run();
        }}
      >
        <button
          className="secondary-button"
          type="button"
          disabled={exportAll.pending}
          onClick={() => void exportAll.run()}
        >
          Save a backup
        </button>
        <label className="field">
          Type “{name}” to delete it
          <input
            value={typed}
            autoComplete="off"
            onChange={(e) => {
              setTyped(e.target.value);
              remove.clearError();
            }}
          />
        </label>
        <div className="button-row">
          <button
            className="text-button danger"
            type="submit"
            disabled={!matches || remove.pending}
          >
            Delete for good
          </button>
          <button
            className="secondary-button"
            type="button"
            onClick={() => {
              setAsking(false);
              setTyped("");
            }}
          >
            Cancel
          </button>
        </div>
        <ErrorMessage error={remove.error ?? exportAll.error} />
      </form>
    </section>
  );
}
