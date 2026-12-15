import { useId } from "react";
import { useAsyncAction } from "../../controllers/useAsyncAction";
import {
  daysIn,
  DUE_DAY_CHOICES,
  DUE_REPEATS,
  dueDaysIn,
  dueSummary,
  MONTHS_EVERY,
  monthsStartChoices,
  monthWeeks,
  nextDueMonth,
  nextWeekday,
  startRule,
  upcomingDue,
  WEEKDAYS,
  weekdayIndex,
  weekStartChoices,
  YEARLY_YEAR,
  type DueLabel,
  type DueRepeat,
  type DueRule,
  type MonthsEvery,
} from "../../models/dueDates";
import { formatDay, formatMonth, type Month } from "../../models/month";
import type { IsoDate } from "../../models/types";
import { ErrorMessage } from "../components";

/**
 * "Due 15th" on line 1 of an envelope's row (Compact rows too). Amber from
 * 3 days before through a due day in the current month; screen readers
 * hear "soon". Muted "Next Jan 15" in a month it is not due.
 */
export function DueChip({ due }: { due: DueLabel | null }) {
  if (!due) return null;
  return (
    <span className={due.soon ? "due-chip soon" : due.next ? "due-chip next" : "due-chip"}>
      {due.text}
      {due.soon && <span className="visually-hidden"> (soon)</span>}
    </span>
  );
}

/** A labelled select in the due date fields. */
function DueSelect({
  label,
  value,
  disabled,
  onChange,
  children,
}: {
  label: string;
  value: string | number;
  disabled: boolean;
  onChange: (value: string) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="sheet-field">
      <span className="sheet-field-label">{label}</span>
      <select
        className="sheet-field-value"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </select>
    </label>
  );
}

const dayOptions = (from = 1, to = 31) =>
  DUE_DAY_CHOICES.filter((c) => c.day >= from && c.day <= to).map((c) => (
    <option key={c.day} value={c.day}>
      {c.label}
    </option>
  ));

const MONTH_NAMES = Array.from({ length: 12 }, (_, i) =>
  new Date(YEARLY_YEAR, i, 1).toLocaleDateString("en-US", { month: "long" }),
);

/**
 * The envelope sheet's Due date: how it repeats (None, Monthly, Every few
 * months, Weekly, Twice a month, Yearly, Once), the fields that kind needs,
 * a line saying what was picked, and a calendar of the month on screen.
 * Every pick is saved at once, so each is a whole rule (`startRule` fills
 * in a new kind). Display only.
 */
export function DueDateField({
  envelopeName,
  due,
  month,
  today,
  onSave,
}: {
  envelopeName: string;
  due: DueRule | null;
  /** The month on screen, for the calendar. */
  month: Month;
  today: IsoDate;
  onSave: (due: DueRule | null) => Promise<void>;
}) {
  const save = useAsyncAction(onSave);
  const name = useId();
  const busy = save.pending;
  const set = (rule: DueRule | null) => void save.run(rule);
  const pick = (repeat: DueRepeat | null) => set(repeat && startRule(repeat, due, today));

  return (
    <div className="due-date-field">
      <fieldset className="due-repeat">
        <legend className="sheet-field-label">Due date for {envelopeName}</legend>
        {[{ repeat: null, label: "None" }, ...DUE_REPEATS].map((choice) => (
          <label key={choice.label} className="due-repeat-choice">
            <input
              type="radio"
              name={name}
              checked={(due?.repeat ?? null) === choice.repeat}
              disabled={busy}
              onChange={() => pick(choice.repeat)}
            />
            {choice.label}
          </label>
        ))}
      </fieldset>

      {due && (
        <div className="due-fields">
          <RuleFields rule={due} today={today} busy={busy} onChange={set} />
        </div>
      )}
      {due && <p className="due-summary">{dueSummary(due, today)}</p>}
      <ErrorMessage error={save.error} />
      {due && <DueCalendar rule={due} month={month} today={today} />}
    </div>
  );
}

/** The fields one kind of rule needs; each change saves a whole new rule. */
function RuleFields({
  rule,
  today,
  busy,
  onChange,
}: {
  rule: DueRule;
  today: IsoDate;
  busy: boolean;
  onChange: (rule: DueRule) => void;
}) {
  const weekdayName = useId();
  switch (rule.repeat) {
    case "month":
      return (
        <DueSelect
          label="Day"
          value={rule.day}
          disabled={busy}
          onChange={(v) => onChange({ ...rule, day: Number(v) })}
        >
          {dayOptions()}
        </DueSelect>
      );

    case "months": {
      const shown = nextDueMonth(rule, today) ?? rule.start;
      return (
        <>
          <DueSelect
            label="Every"
            value={rule.every}
            disabled={busy}
            onChange={(v) => {
              const every = Number(v) as MonthsEvery;
              // Keep the next month it is due when it is still one of the choices.
              const start = monthsStartChoices(today, every).includes(shown)
                ? shown
                : today.slice(0, 7);
              onChange({ ...rule, every, start });
            }}
          >
            {MONTHS_EVERY.map((n) => (
              <option key={n} value={n}>
                {n} months
              </option>
            ))}
          </DueSelect>
          <DueSelect
            label="Day"
            value={rule.day}
            disabled={busy}
            onChange={(v) => onChange({ ...rule, day: Number(v) })}
          >
            {dayOptions()}
          </DueSelect>
          <DueSelect
            label="Next due in"
            value={shown}
            disabled={busy}
            onChange={(v) => onChange({ ...rule, start: v })}
          >
            {monthsStartChoices(today, rule.every).map((m) => (
              <option key={m} value={m}>
                {formatMonth(m)}
              </option>
            ))}
          </DueSelect>
        </>
      );
    }

    case "week": {
      const weekday = weekdayIndex(rule.on);
      const next = upcomingDue(rule, today, 1)[0]!;
      return (
        <>
          <DueSelect
            label="Every"
            value={rule.every}
            disabled={busy}
            onChange={(v) => onChange({ ...rule, every: Number(v) as 1 | 2, on: next })}
          >
            <option value={1}>Week</option>
            <option value={2}>2 weeks</option>
          </DueSelect>
          <fieldset className="due-weekdays">
            <legend className="sheet-field-label">On</legend>
            {WEEKDAYS.map((day, index) => (
              <label key={day.name} className="due-weekday" title={day.name}>
                <input
                  type="radio"
                  name={weekdayName}
                  checked={weekday === index}
                  disabled={busy}
                  aria-label={day.name}
                  onChange={() => onChange({ ...rule, on: nextWeekday(today, index) })}
                />
                <span aria-hidden="true">{day.short}</span>
              </label>
            ))}
          </fieldset>
          {rule.every === 2 && (
            <DueSelect
              label="Next due"
              value={next}
              disabled={busy}
              onChange={(v) => onChange({ ...rule, on: v })}
            >
              {weekStartChoices(today, weekday).map((d) => (
                <option key={d} value={d}>
                  {formatDay(d, today)}
                </option>
              ))}
            </DueSelect>
          )}
        </>
      );
    }

    case "twice_month":
      return (
        <>
          <DueSelect
            label="First day"
            value={rule.day}
            disabled={busy}
            onChange={(v) => {
              const day = Number(v);
              onChange({ ...rule, day, day2: Math.max(rule.day2, day + 1) });
            }}
          >
            {dayOptions(1, 30)}
          </DueSelect>
          <DueSelect
            label="Second day"
            value={rule.day2}
            disabled={busy}
            onChange={(v) => onChange({ ...rule, day2: Number(v) })}
          >
            {dayOptions(rule.day + 1)}
          </DueSelect>
        </>
      );

    case "year": {
      const mon = rule.on.slice(5, 7);
      const day = Number(rule.on.slice(8, 10));
      const yearly = (m: string, d: number) => {
        const last = daysIn(`${YEARLY_YEAR}-${m}`);
        return `${YEARLY_YEAR}-${m}-${String(Math.min(d, last)).padStart(2, "0")}`;
      };
      return (
        <>
          <DueSelect
            label="Month"
            value={mon}
            disabled={busy}
            onChange={(v) => onChange({ ...rule, on: yearly(v, day) })}
          >
            {MONTH_NAMES.map((label, i) => {
              const value = String(i + 1).padStart(2, "0");
              return (
                <option key={value} value={value}>
                  {label}
                </option>
              );
            })}
          </DueSelect>
          <DueSelect
            label="Day"
            value={day}
            disabled={busy}
            onChange={(v) => onChange({ ...rule, on: yearly(mon, Number(v)) })}
          >
            {dayOptions(1, daysIn(`${YEARLY_YEAR}-${mon}`))}
          </DueSelect>
        </>
      );
    }

    case "once":
      return (
        <label className="sheet-field">
          <span className="sheet-field-label">Date</span>
          <input
            className="sheet-field-value"
            type="date"
            value={rule.on}
            min={today}
            disabled={busy}
            // Saved only once the date is whole (an empty field while typing is skipped).
            onChange={(event) =>
              event.target.value && onChange({ ...rule, on: event.target.value })
            }
          />
        </label>
      );
  }
}

/**
 * A small calendar of the month on screen with the envelope's due days
 * filled in and today ringed (in the current month).
 */
function DueCalendar({ rule, month, today }: { rule: DueRule; month: Month; today: IsoDate }) {
  const due = new Set(dueDaysIn(rule, month));
  const todayDay = today.slice(0, 7) === month ? Number(today.slice(8, 10)) : null;
  return (
    <table className="due-calendar">
      <caption>{formatMonth(month)}</caption>
      <thead>
        <tr>
          {WEEKDAYS.map((day) => (
            <th key={day.name} scope="col" abbr={day.name}>
              {day.short}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {monthWeeks(month).map((week, w) => (
          <tr key={w}>
            {week.map((day, d) => (
              <td
                key={d}
                className={
                  [day !== null && due.has(day) && "due", day === todayDay && "today"]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
              >
                {day}
                {day !== null && due.has(day) && <span className="visually-hidden"> (due)</span>}
                {day === todayDay && <span className="visually-hidden"> today</span>}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
