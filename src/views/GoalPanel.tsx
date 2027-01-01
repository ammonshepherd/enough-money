import { useId, useState, type FormEvent } from "react";
import { useAsyncAction } from "../controllers/useAsyncAction";
import type { GoalTyped } from "../controllers/useBudgetPage";
import type { GoalProgress } from "../models/budgetMath";
import { GOAL_KINDS, GOAL_REPEATS, goalDateAfter, repeatText } from "../models/goals";
import { centsToInput } from "../models/money";
import {
  addMonths,
  currentMonth,
  formatLongDay,
  formatMonth,
  formatShortDay,
  monthName,
  monthOf,
  todayIso,
} from "../models/month";
import type { EnvelopeGoal, GoalRepeat, IsoDate } from "../models/types";
import { AmountInput } from "./AmountInput";
import { ErrorMessage, Money } from "./components";

type Goal = EnvelopeGoal & { progress: GoalProgress };
type GoalStart = { date: IsoDate; repeatMonths: GoalRepeat } | null;

/**
 * The envelope sheet's goal: a ring, the amount, and a note for this month
 * (what to assign, what is left to assign, or on track). By a date it also
 * says what is to go, the time left and what each later month needs; a goal
 * that comes back (v0.75.0) says what comes next. Only monthly amounts,
 * never a week or a day (decided in v0.68.4: too many paces confused).
 * Display only, like Planned.
 * Met: a full ring, "Goal reached" and Archive goal. Past its date: how much
 * short. Without a goal: "Set a goal…".
 */
export function GoalPanel({
  envelopeName,
  goal,
  start,
  onSave,
  onArchive,
  onDelete,
}: {
  envelopeName: string;
  goal: Goal | null;
  /** What a new goal's date and repeat start with (the envelope's due date), or null. */
  start: GoalStart;
  onSave: (typed: GoalTyped) => Promise<void>;
  onArchive: (goalId: string) => Promise<void>;
  onDelete: (goalId: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const archive = useAsyncAction(onArchive);
  const remove = useAsyncAction(onDelete);

  if (editing || !goal) {
    if (!editing) {
      return (
        <section className="goal-panel empty" aria-label="Goal">
          <button className="goal-set" type="button" onClick={() => setEditing(true)}>
            Set a goal…
          </button>
        </section>
      );
    }
    return (
      <section className="goal-panel" aria-label="Goal">
        <GoalForm
          envelopeName={envelopeName}
          goal={goal}
          start={start}
          onSave={async (typed) => {
            await onSave(typed);
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
          onDelete={
            goal
              ? async () => {
                  if ((await remove.run(goal.id)).ok) setEditing(false);
                }
              : null
          }
          deleting={remove.pending}
        />
        <ErrorMessage error={remove.error} />
      </section>
    );
  }

  const { progress: p } = goal;
  const open = p.status === "open";
  return (
    <section className={`goal-panel ${p.status}`} aria-label="Goal">
      <div className="goal-summary">
        <GoalRing fraction={p.fraction} met={p.have >= p.goal} />
        <div className="goal-text">
          <span className="goal-label">Goal</span>
          <strong className="goal-amount">
            {goal.kind === "refill" && "Refill to "}
            <Money cents={p.goal} />
            {goal.kind === "set_aside" && " a month"}
          </strong>
          <span className="goal-date">{whenText(goal)}</span>
          <span className="goal-have">
            <HaveText goal={goal} />
          </span>
        </div>
      </div>

      {p.status === "met" && <p className="goal-status">Goal reached</p>}
      {p.status === "past" && (
        <p className="goal-status">
          <Money cents={p.left} /> short, date passed
        </p>
      )}
      {open && (
        <div className="goal-pace">
          {p.due && (
            <p className="goal-status">
              {p.left > 0 ? (
                <>
                  <Money cents={p.left} /> to go · {timeLeftText(p, p.due)}
                </>
              ) : (
                // In its month, a repeating bill may be paid already: the
                // money was set aside, whether or not it is still there.
                `${p.have >= p.goal ? "Ready" : "Set aside"} for ${formatLongDay(p.due)}`
              )}
            </p>
          )}
          <MonthNote goal={goal} />
          <NextText goal={goal} />
        </div>
      )}

      <div className="goal-actions">
        {p.status === "met" && (
          <button
            className="goal-archive"
            type="button"
            disabled={archive.pending}
            onClick={() => void archive.run(goal.id)}
          >
            Archive goal
          </button>
        )}
        <button className="text-button" type="button" onClick={() => setEditing(true)}>
          Edit goal
        </button>
      </div>
      <ErrorMessage error={archive.error} />
    </section>
  );
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "15 days left", "3 months, 19 days left", "due today": the time to the goal date, said once. */
function timeLeftText({ days, timeLeft }: GoalProgress, due: IsoDate) {
  // Only a repeating goal stays open past its day, to the end of the month.
  if (due < todayIso()) return `was due ${formatShortDay(due)}`;
  if (days === 0) return "due today";
  const parts = [
    timeLeft.months > 0 ? count(timeLeft.months, "month") : "",
    timeLeft.days > 0 ? count(timeLeft.days, "day") : "",
  ].filter(Boolean);
  return `${parts.join(", ")} left`;
}

/** "by Mar 3, 2027 · every year", or how a monthly goal comes back. */
function whenText(goal: Goal) {
  if (goal.kind === "set_aside") return "Set aside every month";
  if (goal.kind === "refill") return "Every month";
  const by = `by ${formatLongDay(goal.progress.due ?? goal.date)}`;
  return goal.repeatMonths ? `${by} · ${repeatText(goal.repeatMonths)}` : by;
}

/** What is there so far, by kind. */
function HaveText({ goal }: { goal: Goal }) {
  const { progress: p } = goal;
  if (goal.kind === "set_aside") {
    return (
      <>
        <Money cents={p.have} /> of <Money cents={p.goal} /> set aside
      </>
    );
  }
  if (goal.kind === "refill") {
    return (
      <>
        <Money cents={p.carried} /> left over + <Money cents={p.thisMonth.done} /> assigned
      </>
    );
  }
  return (
    <>
      <Money cents={p.have} /> saved · {Math.floor(p.fraction * 100)}%
    </>
  );
}

/**
 * This month's part of the goal: what to assign, what is still left to
 * assign, or that the month is on track. The share is fixed when the month
 * begins, so assigning it never moves it.
 */
function MonthNote({ goal: { kind, progress: p } }: { goal: Goal }) {
  const { share, left, month } = p.thisMonth;
  if (left === 0) {
    return (
      <p className="goal-month on-track">
        <span aria-hidden="true">✓</span> On track for {monthName(month)}
      </p>
    );
  }
  return (
    <p className="goal-month">
      {left >= share ? (
        <>
          Assign <Money cents={left} /> in {monthName(month)}
        </>
      ) : (
        <>
          <Money cents={left} />
          {/* A monthly goal says its whole amount above. */}
          {kind === "by_date" && (
            <>
              {" "}
              of <Money cents={share} />
            </>
          )}{" "}
          left to assign in {monthName(month)}
        </>
      )}
    </p>
  );
}

/** What the months after this one need. */
function NextText({ goal }: { goal: Goal }) {
  const { progress: p } = goal;
  const next = monthName(addMonths(p.thisMonth.month, 1));
  if (goal.kind !== "by_date") {
    return (
      <p className="goal-then">
        {next} asks for <Money cents={p.goal} />
        {goal.kind === "refill" ? " less what is left over" : " again"}
      </p>
    );
  }
  if (p.perMonth > 0 && p.due) {
    return (
      <p className="goal-then">
        Then <Money cents={p.perMonth} /> a month through {formatMonth(monthOf(p.due))}
      </p>
    );
  }
  if (goal.repeatMonths && p.due && p.months === 1) {
    const after = goalDateAfter({ date: goal.date, repeatMonths: goal.repeatMonths }, p.due);
    return (
      <p className="goal-then">
        {next} starts saving for {formatLongDay(after)}
      </p>
    );
  }
  return null;
}

/** A ring filled to `fraction` (0 to 1); decorative, the numbers are in text beside it. */
function GoalRing({ fraction, met }: { fraction: number; met: boolean }) {
  const r = 26;
  const length = 2 * Math.PI * r;
  return (
    <svg className="goal-ring" width="64" height="64" viewBox="0 0 64 64" aria-hidden="true">
      <circle className="goal-ring-track" cx="32" cy="32" r={r} fill="none" strokeWidth="8" />
      <circle
        className={met ? "goal-ring-fill met" : "goal-ring-fill"}
        cx="32"
        cy="32"
        r={r}
        fill="none"
        strokeWidth="8"
        strokeLinecap="round"
        strokeDasharray={`${length * fraction} ${length}`}
        transform="rotate(-90 32 32)"
      />
      {met && (
        <path
          className="goal-ring-tick"
          d="M22 33l7 7 13-15"
          fill="none"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

function GoalForm({
  envelopeName,
  goal,
  start,
  onSave,
  onCancel,
  onDelete,
  deleting,
}: {
  envelopeName: string;
  goal: Goal | null;
  start: GoalStart;
  onSave: (typed: GoalTyped) => Promise<void>;
  onCancel: () => void;
  onDelete: (() => Promise<void>) | null;
  deleting: boolean;
}) {
  // An existing goal shows the date it works toward now, not its first one.
  const dated =
    goal?.kind === "by_date"
      ? { date: goal.progress.due ?? goal.date, repeatMonths: goal.repeatMonths }
      : start;
  const [typed, setTyped] = useState<GoalTyped>({
    kind: goal?.kind ?? "by_date",
    amount: goal ? centsToInput(goal.amount) : "",
    date: dated?.date ?? "",
    repeatMonths: dated?.repeatMonths ?? null,
  });
  const save = useAsyncAction(onSave);
  const radios = useId();
  const set = (change: Partial<GoalTyped>) => {
    setTyped((t) => ({ ...t, ...change }));
    save.clearError();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save.run(typed);
  };

  return (
    <form className="form goal-form" noValidate onSubmit={submit}>
      <h3>{goal ? "Edit goal" : "Set a goal"}</h3>
      <fieldset className="due-repeat">
        <legend className="visually-hidden">Kind of goal for {envelopeName}</legend>
        {GOAL_KINDS.map(({ kind, label }) => (
          <label key={kind} className="due-repeat-choice">
            <input
              type="radio"
              name={radios}
              checked={typed.kind === kind}
              onChange={() => set({ kind })}
            />
            {label}
          </label>
        ))}
      </fieldset>
      <p className="goal-about">{GOAL_KINDS.find((k) => k.kind === typed.kind)?.about}</p>
      <label className="field">
        {typed.kind === "by_date"
          ? "Goal amount"
          : typed.kind === "refill"
            ? "Refill up to"
            : "Amount each month"}
        <AmountInput
          aria-label={`Goal amount for ${envelopeName}`}
          value={typed.amount}
          placeholder="0.00"
          onChange={(amount) => set({ amount })}
        />
      </label>
      {typed.kind === "by_date" && (
        <>
          <label className="field">
            Reach it by
            <input
              type="date"
              aria-label={`Goal date for ${envelopeName}`}
              value={typed.date}
              min={typed.repeatMonths ? `${currentMonth()}-01` : todayIso()}
              onChange={(event) => set({ date: event.target.value })}
            />
          </label>
          <label className="field">
            Repeats
            <select
              aria-label={`How the goal for ${envelopeName} repeats`}
              value={typed.repeatMonths ?? ""}
              onChange={(event) =>
                set({
                  repeatMonths:
                    GOAL_REPEATS.find((r) => String(r.months) === event.target.value)?.months ??
                    null,
                })
              }
            >
              <option value="">Doesn’t repeat</option>
              {GOAL_REPEATS.map(({ months, label }) => (
                <option key={months} value={months}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      <ErrorMessage error={save.error} />
      <div className="goal-actions">
        <button className="primary-button" type="submit" disabled={save.pending}>
          Save goal
        </button>
        <button className="text-button" type="button" onClick={onCancel}>
          Cancel
        </button>
        {onDelete && (
          <button
            className="text-button danger"
            type="button"
            disabled={deleting}
            onClick={() => {
              if (window.confirm(`Remove the goal for ${envelopeName}?`)) void onDelete();
            }}
          >
            Remove goal
          </button>
        )}
      </div>
    </form>
  );
}
