import { useState, type FormEvent, type ReactNode } from "react";
import { useAsyncAction } from "../controllers/useAsyncAction";
import { useBackupFile } from "../controllers/useBackup";
import type { Budget } from "../controllers/useBudget";
import { useBudgets, useOtherPeople } from "../controllers/useBudgets";
import { describeBackup } from "../models/backup";
import { copyPreview, newBudgetName, restoredName } from "../models/budgetCopy";
import type { BudgetSummary } from "../models/household";
import { todayIso } from "../models/month";
import type { BudgetData } from "../models/types";
import { ErrorMessage, Money } from "./components";

/** How a new budget starts. */
export type BudgetStart = "scratch" | "copy" | "file";

/**
 * New budget (v0.77.0): a name, how it starts, and whom to share it with.
 * Manage → Budgets and Restore from Backup open it. Without an open budget
 * (`data` null, on Name your budget) it only offers a backup file, since
 * starting from scratch is that page's own form.
 */
export function NewBudget({
  budget,
  data,
  budgets,
  userId,
  initialStart = "scratch",
  onCancel,
}: {
  budget: Budget;
  data: BudgetData | null;
  budgets: BudgetSummary[];
  userId: string | null;
  initialStart?: BudgetStart;
  onCancel: () => void;
}) {
  const actions = useBudgets(budget, data);
  const others = useOtherPeople(budget, data, userId);
  const file = useBackupFile();
  const today = todayIso();
  const [start, setStart] = useState<BudgetStart>(data ? initialStart : "file");
  const [startsOn, setStartsOn] = useState(`${today.slice(0, 8)}01`);
  const [share, setShare] = useState(true);
  // The name follows the other choices until it is typed in.
  const [typedName, setTypedName] = useState<string | null>(null);

  const names = budgets.map((b) => b.name);
  const validDate = startsOn !== "" && startsOn <= today;
  const suggested =
    start === "file"
      ? file.chosen && restoredName(file.chosen.summary.householdName, names)
      : data && newBudgetName(data.household.name, start === "copy" ? startsOn : today, names);
  const name = typedName ?? suggested ?? "";
  const ready =
    name.trim() !== "" &&
    (start === "scratch" || (start === "copy" ? validDate : file.chosen !== null));

  const create = useAsyncAction(async () => {
    const input = {
      name,
      ...(data && share && others.length > 0 && { peopleOf: data.household.id }),
    };
    if (start === "copy") await actions.copy(input, startsOn);
    else await actions.create({ ...input, backup: file.chosen?.backup });
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready && !create.pending) void create.run();
  };
  const choose = (next: BudgetStart) => {
    setStart(next);
    create.clearError();
  };

  return (
    <section className="list-card" aria-labelledby="new-budget-title">
      <div className="section-heading">
        <h2 id="new-budget-title">{data ? "New budget" : "Restore a backup"}</h2>
      </div>
      <form className="form" onSubmit={submit} aria-labelledby="new-budget-title">
        {data && (
          <fieldset className="budget-starts">
            <legend>How it starts</legend>
            <Start
              value="scratch"
              title="From scratch"
              detail="A few starter envelopes, then setup step by step"
              chosen={start}
              onChoose={choose}
            />
            <Start
              value="copy"
              title="Copy my accounts and envelopes"
              detail={`From ${data.household.name}, without its transactions`}
              chosen={start}
              onChoose={choose}
            />
            <Start
              value="file"
              title="From a backup file"
              detail="Everything in the file, as it was"
              chosen={start}
              onChoose={choose}
            />
          </fieldset>
        )}

        {start === "copy" && data && (
          <>
            <label className="field">
              Starts on
              <input
                type="date"
                value={startsOn}
                max={today}
                required
                onChange={(e) => {
                  setStartsOn(e.target.value);
                  create.clearError();
                }}
              />
            </label>
            {validDate ? (
              <CopyNotes data={data} startsOn={startsOn} />
            ) : (
              <ErrorMessage error="Choose today or an earlier day." />
            )}
          </>
        )}

        {start === "file" && (
          <>
            <label className="field">
              Backup file
              <input
                type="file"
                accept=".json,application/json"
                onChange={(event) => {
                  create.clearError();
                  void file.choose(event.target.files?.[0] ?? null);
                }}
              />
            </label>
            <ErrorMessage error={file.error} />
            {file.chosen && (
              <p className="budget-note" role="status">
                {file.chosen.fileName} holds {file.chosen.summary.householdName}, saved{" "}
                {new Date(file.chosen.summary.exportedAt).toLocaleString("en-US")}:{" "}
                {describeBackup(file.chosen.summary)}.
              </p>
            )}
            <p className="budget-note">
              The backup becomes a new budget.
              {data && " Your other budgets don’t change. To only check a file, press Cancel."}
            </p>
          </>
        )}

        <label className="field">
          Budget name
          <input
            value={name}
            maxLength={100}
            onChange={(e) => {
              setTypedName(e.target.value);
              create.clearError();
            }}
          />
        </label>

        {others.length > 0 && (
          <label className="budget-share">
            <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />
            <span>
              Share it with the same people
              <small>{others.map((m) => m.email).join(", ")}</small>
            </span>
          </label>
        )}

        <div className="button-row">
          <button className="primary-button" type="submit" disabled={!ready || create.pending}>
            {create.pending ? "Creating..." : "Create budget"}
          </button>
          <button
            className="secondary-button"
            type="button"
            disabled={create.pending}
            onClick={onCancel}
          >
            Cancel
          </button>
        </div>
        <ErrorMessage error={create.error} />
      </form>
    </section>
  );
}

function Start({
  value,
  title,
  detail,
  chosen,
  onChoose,
}: {
  value: BudgetStart;
  title: string;
  detail: string;
  chosen: BudgetStart;
  onChoose: (value: BudgetStart) => void;
}) {
  return (
    <label className="budget-start">
      <input
        type="radio"
        name="budget-start"
        checked={chosen === value}
        onChange={() => onChoose(value)}
      />
      <span>
        <strong>{title}</strong>
        <small>{detail}</small>
      </span>
    </label>
  );
}

/** What a copy starts with, and what stays behind. */
function CopyNotes({ data, startsOn }: { data: BudgetData; startsOn: string }) {
  const { toAssign, cards, later } = copyPreview(data, startsOn);
  const notes: [string, ReactNode][] = [
    [
      "assign",
      <>
        Your bank accounts held <Money cents={toAssign} /> that morning. All of it starts as
        Available to Assign, to put in envelopes again.
      </>,
    ],
    ...cards.map((card): [string, ReactNode] => [
      card.name,
      <>
        {card.name} starts at <Money cents={card.owed} />, with nothing set aside to pay it yet, so
        assign to its payment envelope first.
      </>,
    ]),
  ];
  if (later > 0) {
    notes.push([
      "later",
      <>
        {later === 1
          ? "1 transaction from that day on isn’t copied."
          : `${later} transactions from that day on aren’t copied.`}{" "}
        Import the bank’s file again in the new budget, or type them in.
      </>,
    ]);
  }
  notes.push([
    "before",
    "Bring this budget up to date first: the new one doesn’t take bank transactions dated before it starts.",
  ]);
  return (
    <ul className="budget-notes">
      {notes.map(([key, note]) => (
        <li key={key}>{note}</li>
      ))}
    </ul>
  );
}
