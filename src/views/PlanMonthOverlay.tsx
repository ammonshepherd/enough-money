import { useState, type FormEvent, type KeyboardEvent } from "react";
import { useAsyncAction } from "../controllers/useAsyncAction";
import type { Budget } from "../controllers/useBudget";
import { usePlanMonth, type PlanMonth } from "../controllers/usePlanMonth";
import type { PlanningGoal } from "../models/budgetMath";
import type { DueLabel } from "../models/dueDates";
import { repeatText } from "../models/goals";
import { centsToInput, formatCents } from "../models/money";
import {
  formatMonth,
  monthName,
  monthOf,
  monthRange,
  shortMonthName,
  shortMonthYear,
  type Month,
} from "../models/month";
import {
  incomeTyped,
  plannedTyped,
  hasGoalsToPlan,
  type PlanEnvelope,
  type PlanFill,
} from "../models/monthPlanning";
import type { BudgetData } from "../models/types";
import { AmountInput } from "./AmountInput";
import { DueChip } from "./budget/DueDay";
import { Star } from "./budget/SavedCell";
import { ErrorMessage, Money } from "./components";
import { AddName, StepsSheet } from "./StepsSheet";

const NOT_AN_AMOUNT = "Enter an amount like 12.34";

/**
 * Planning a month in three steps (v0.74.0, see src/models/monthPlanning.ts),
 * over the Budget page of a month with no plan. Nothing changes until Save
 * plan, except an envelope added in step 2. Not now, × and Escape close it;
 * what was typed is kept on the device.
 */
export function PlanMonthOverlay({
  budget,
  data,
  month,
  userId,
  due,
  onClose,
  onSaved,
  onUpload,
}: {
  budget: Budget;
  data: BudgetData;
  month: Month;
  userId: string;
  due: (envelopeId: string) => DueLabel | null;
  onClose: () => void;
  onSaved: () => void;
  onUpload: () => void;
}) {
  const planning = usePlanMonth(budget, data, month, userId);
  const { draft, step } = planning;
  const name = monthName(month);
  const save = useAsyncAction(async () => {
    const question = `Someone else changed ${name}’s plan while you were planning. Replace it with yours?`;
    const saved = (await planning.save(false)) || (window.confirm(question) && planning.save(true));
    if (await saved) onSaved();
  });
  const last = draft.step === planning.count - 1;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!planning.ready || save.pending) return;
    if (last) void save.run();
    else planning.next();
  };

  const source = planning.plan.lastPlannedMonth;
  const text = {
    income: { title: "Expected income", intro: `How much do you think you’ll make in ${name}?` },
    envelopes: {
      title: "Your envelopes",
      intro: source
        ? `${monthName(source)}’s envelopes are selected. Leave out any you don’t need in ${name}.`
        : `Leave out any you don’t need in ${name}.`,
    },
    amounts: { title: "Plan where it goes", intro: "Enter an amount for each envelope." },
  }[step];

  return (
    <StepsSheet
      label={`Plan ${formatMonth(month)}`}
      className="plan-month"
      index={draft.step}
      count={planning.count}
      detail={formatMonth(month)}
      title={text.title}
      intro={<p>{text.intro}</p>}
      onClose={onClose}
      left={
        draft.step === 0
          ? { label: "Not now", onClick: onClose }
          : { label: "Back", onClick: planning.back }
      }
      next={{ label: last ? "Save plan" : "Next", disabled: !planning.ready || save.pending }}
      formId="plan-step"
    >
      <form id="plan-step" className="setup-body" onSubmit={submit}>
        {step === "income" && <IncomeStep planning={planning} month={month} />}
      </form>
      {step === "income" && (
        <button className="text-button plan-upload" type="button" onClick={onUpload}>
          Upload a plan CSV instead
        </button>
      )}
      {step === "envelopes" && <EnvelopesStep planning={planning} />}
      {step === "amounts" && <AmountsStep planning={planning} due={due} />}
      <ErrorMessage error={save.error} />
    </StepsSheet>
  );
}

/** Step 1: typed, or one tap on a suggestion. Empty means no limit on Planned. */
function IncomeStep({ planning, month }: { planning: PlanMonth; month: Month }) {
  const { draft, incomeOptions } = planning;
  const typed = incomeTyped(draft.income);
  return (
    <>
      <label className="field">
        Expected income for {formatMonth(month)}
        <AmountInput value={draft.income} placeholder="0.00" onChange={planning.setIncome} />
      </label>
      <ErrorMessage error={typed === "invalid" ? NOT_AN_AMOUNT : null} />
      {incomeOptions.length > 0 && (
        <div className="expected-income-options" role="group" aria-label="Suggested amounts">
          {incomeOptions.map((option) => (
            <button
              key={option.label}
              className="secondary-button"
              type="button"
              aria-pressed={typed === option.amount}
              onClick={() => planning.setIncome(centsToInput(option.amount))}
            >
              <span>{option.label}</span> <Money cents={option.amount} />
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/** Step 2: which envelopes this month's plan uses. */
function EnvelopesStep({ planning }: { planning: PlanMonth }) {
  const { plan, draft } = planning;
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const all = plan.groups.every((g) => g.envelopes.every((e) => draft.selected.includes(e.id)));
  return (
    <div className="setup-groups">
      {!all && (
        <button className="text-button plan-select-all" type="button" onClick={planning.selectAll}>
          Select all
        </button>
      )}
      {plan.groups.map((group) => (
        <section key={group.id} className="plan-group" aria-label={group.name}>
          <div className="plan-group-bar">
            <h3>{group.name}</h3>
            <button
              className="text-button"
              type="button"
              aria-label={`Add an envelope to ${group.name}`}
              aria-expanded={addingTo === group.id}
              onClick={() => setAddingTo(addingTo === group.id ? null : group.id)}
            >
              + Add
            </button>
          </div>
          {addingTo === group.id && (
            <AddName
              label={`New envelope in ${group.name}`}
              autoFocus
              onAdd={(name) => planning.addEnvelope(group.id, name)}
              onAdded={() => setAddingTo(null)}
            />
          )}
          <ul>
            {group.envelopes.map((envelope) => (
              <li key={envelope.id}>
                <label className="plan-choice">
                  <input
                    type="checkbox"
                    checked={draft.selected.includes(envelope.id)}
                    onChange={(event) => planning.select(envelope.id, event.target.checked)}
                  />
                  <span>{envelope.name}</span>
                  {envelope.goal && !envelope.goal.reached && (
                    <span className="plan-goal">{goalChoiceText(envelope.goal)}</span>
                  )}
                </label>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Enter in an amount goes on to the next one (it never saves the plan). */
function toNextAmount(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key !== "Enter") return;
  event.preventDefault();
  const fields = [
    ...(event.currentTarget
      .closest(".plan-amounts")
      ?.querySelectorAll<HTMLInputElement>(".plan-row input") ?? []),
  ];
  const next = fields[fields.indexOf(event.currentTarget) + 1];
  if (next) {
    next.focus();
    next.select();
  } else event.currentTarget.blur();
}

/** Step 3: an amount for each envelope, beside what it spent and what its goal needs. */
function AmountsStep({
  planning,
  due,
}: {
  planning: PlanMonth;
  due: (envelopeId: string) => DueLabel | null;
}) {
  const { plan, draft, totals, chosen } = planning;
  const { last, averageMonths } = plan.figures;
  const over = totals.over > 0;
  const lastName = shortMonthName(last.month);
  const average = monthRange(averageMonths);
  const fills: { source: PlanFill; label: string }[] = [
    ...(plan.lastPlannedMonth
      ? [{ source: "plan" as const, label: `${monthName(plan.lastPlannedMonth)}’s plan` }]
      : []),
    { source: "spent", label: "Spending" },
    ...(average ? [{ source: "average" as const, label: "Average" }] : []),
    ...(hasGoalsToPlan(plan) ? [{ source: "goals" as const, label: "Goals" }] : []),
    { source: "blank", label: "Blank" },
  ];
  return (
    <div className="plan-amounts">
      <p className={over ? "setup-left over" : "setup-left"} role="status">
        <span>
          Planned <Money cents={totals.planned} />
          {totals.expected !== null && (
            <>
              {" "}
              of <Money cents={totals.expected} />
            </>
          )}
        </span>
        {totals.left !== null && (
          <strong>
            {over
              ? `Over planned ${formatCents(totals.over)}`
              : `${formatCents(totals.left)} left to plan`}
          </strong>
        )}
      </p>
      <div className="plan-fill" role="group" aria-label="Fill amounts from">
        <span>Fill amounts from</span>
        {fills.map(({ source, label }) => (
          <button
            key={source}
            type="button"
            aria-pressed={!draft.typed && draft.filledFrom === source}
            onClick={() => {
              const question =
                source === "goals"
                  ? "Replace the amounts of envelopes with a goal?"
                  : "Replace the amounts you typed?";
              if (!draft.typed || window.confirm(question)) {
                planning.fill(source);
              }
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="setup-note">
        {lastName} is what was spent{last.soFar && " so far"}.{" "}
        {average ? `Avg is the average for ${average}.` : "There is no finished month to average."}
      </p>
      <div className="plan-table">
        <div className="plan-colhead" aria-hidden="true">
          <span>Envelope</span>
          <span>
            Spent, {lastName}
            {last.soFar && " so far"}
          </span>
          <span>{average ? `Average, ${average}` : "Average"}</span>
          <span>{monthName(plan.month)}</span>
        </div>
        {chosen.map((group) => (
          <section key={group.id} className="plan-group" aria-label={group.name}>
            <div className="plan-group-bar">
              <h3>{group.name}</h3>
              <Money cents={group.planned} />
            </div>
            <ul>
              {group.envelopes.map((envelope) => (
                <AmountRow
                  key={envelope.id}
                  envelope={envelope}
                  lastName={lastName}
                  due={due(envelope.id)}
                  text={draft.amounts[envelope.id] ?? ""}
                  onChange={(text) => planning.setAmount(envelope.id, text)}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

/** In the envelopes step: "Goal by Jun 2027", "Goal: set aside monthly". */
function goalChoiceText({ goal, due }: PlanningGoal): string {
  if (due) return `Goal by ${shortMonthYear(monthOf(due))}`;
  return goal.kind === "refill" ? "Goal: refill monthly" : "Goal: set aside monthly";
}

/** In the amounts step: "Goal $600.00 by Mar 2027, every year", "Goal: refill to $600.00". */
function goalText({ goal, due, reached }: PlanningGoal): string {
  const amount = formatCents(goal.amount);
  if (goal.kind === "set_aside") return `Goal: ${amount} a month`;
  if (goal.kind === "refill") return `Goal: refill to ${amount}`;
  if (reached) return `Goal ${amount} reached`;
  const repeat = goal.repeatMonths ? `, ${repeatText(goal.repeatMonths)}` : "";
  return `Goal ${amount} by ${shortMonthYear(monthOf(due ?? goal.date))}${repeat}`;
}

/** One envelope: on a phone its figures sit under the name; on a desktop, in columns. */
function AmountRow({
  envelope,
  lastName,
  due,
  text,
  onChange,
}: {
  envelope: PlanEnvelope;
  lastName: string;
  due: DueLabel | null;
  text: string;
  onChange: (text: string) => void;
}) {
  const { last, average, goal } = envelope;
  const amount = plannedTyped(text);
  return (
    <li className="plan-row">
      <span className="plan-name">
        {envelope.name} <DueChip due={due} />
      </span>
      <span className="plan-figures">
        {" "}
        <span className="plan-figure last">
          <span className="plan-figure-label">{lastName}</span> <Money cents={last.spent} />
        </span>
        <span className="plan-figure average">
          <span className="plan-figure-label">Avg</span>{" "}
          {average ? <Money cents={average.spent} /> : "–"}
        </span>
      </span>{" "}
      {last.fromSaved > 0 && (
        <span className="plan-saved last">
          <Star /> <Money cents={last.fromSaved} />{" "}
          <span className="plan-figure-label">of {lastName}</span> from Saved
        </span>
      )}
      {average !== null && average.fromSaved > 0 && (
        <span className="plan-saved average">
          <Star /> <Money cents={average.fromSaved} />{" "}
          <span className="plan-figure-label">of Avg</span> from Saved
        </span>
      )}
      {goal && (
        <span className="plan-goal">
          {goalText(goal)}
          {!goal.reached &&
            (goal.perMonth > 0 ? (
              <button type="button" onClick={() => onChange(centsToInput(goal.perMonth))}>
                {amount !== null && amount >= goal.perMonth && "✓ "}Plan{" "}
                {formatCents(goal.perMonth)}
                {goal.goal.kind === "by_date" && " a month"}
              </button>
            ) : (
              <span>Nothing more needed this month</span>
            ))}
        </span>
      )}
      <AmountInput
        aria-label={`Planned for ${envelope.name}`}
        value={text}
        placeholder="0.00"
        enterKeyHint="next"
        aria-invalid={amount === null}
        onChange={onChange}
        onKeyDown={toNextAmount}
      />
      <ErrorMessage error={amount === null ? NOT_AN_AMOUNT : null} />
    </li>
  );
}
