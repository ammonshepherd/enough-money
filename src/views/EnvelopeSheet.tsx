import { useState, type KeyboardEvent } from "react";
import { messageOf } from "../controllers/errors";
import { useAsyncAction } from "../controllers/useAsyncAction";
import type { BudgetPageState as Page } from "../controllers/useBudgetPage";
import type { RemainingPart } from "../models/envelopeDetail";
import { asDebt, centsToInput, formatCents, formatSignedCents } from "../models/money";
import { formatShortDay, todayIso } from "../models/month";
import { PadAmount } from "./AssignPad";
import { EditableTitle, ErrorMessage, Money, SingleFieldForm, SpentAmount } from "./components";
import { AmountInput } from "./AmountInput";
import { DueDateField } from "./budget/DueDay";
import { GoalPanel } from "./GoalPanel";
import { TagChips } from "./Tags";

type Detail = NonNullable<ReturnType<Page["detail"]>>;

const STAR = "M12 1l2.6 8.4L23 12l-8.4 2.6L12 23l-2.6-8.4L1 12l8.4-2.6z";

/**
 * Everything about one envelope this month, in a sheet at the bottom of the
 * screen: its group (to move it) and name (to rename), what is left and its money flow, the plan, Planned and Assigned to
 * edit, its due day, Saved with "Move some into Saved…" and "Move some into Remaining…", its goal, and its transactions (tap one
 * to edit it).
 */
export function EnvelopeSheet({
  detail,
  page,
  onClose,
  onEditTransaction,
  onPay,
  docked = false,
}: {
  detail: Detail;
  page: Page;
  onClose: () => void;
  /** Opens a transaction in the edit dialog, over this sheet (or, docked, in the panel). */
  onEditTransaction: (id: string) => void;
  /** Pay card (a card's payment envelope): the transaction form filled in with a payment. */
  onPay: () => void;
  /** In the desktop panel rather than a bottom sheet: no drag handle. */
  docked?: boolean;
}) {
  const { row } = detail;
  const [error, setError] = useState<string | null>(null);
  const move = useAsyncAction(page.moveEnvelope);
  const remove = useAsyncAction(async () => {
    await page.deleteEnvelope(row.id);
    onClose();
  });

  /** Saves a typed amount; false (with the reason shown) when it was refused. */
  const save =
    (action: (id: string, text: string) => Promise<void>) =>
    async (text: string): Promise<boolean> => {
      setError(null);
      try {
        await action(row.id, text);
        return true;
      } catch (e) {
        setError(messageOf(e));
        return false;
      }
    };

  return (
    <div className="envelope-sheet">
      {!docked && <div className="sheet-handle" aria-hidden="true" />}
      <header className="sheet-header">
        <div>
          {row.card ? (
            <span className="sheet-eyebrow">{detail.groupName}</span>
          ) : (
            <span className="group-picker">
              <select
                className="sheet-eyebrow"
                aria-label={`Group for ${row.name}`}
                value={detail.groupId}
                disabled={move.pending}
                onChange={(event) => void move.run(row.id, event.target.value)}
              >
                {page.allGroups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.name}
                  </option>
                ))}
              </select>
              <span aria-hidden="true">▾</span>
            </span>
          )}
          {row.card ? (
            <h2>{row.name}</h2>
          ) : (
            <EditableTitle
              name={row.name}
              label="Envelope name"
              onSave={(name) => page.renameEnvelope(row.id, name)}
            />
          )}
        </div>
        <button
          className="sheet-close"
          type="button"
          aria-label="Close"
          // Not the group menu, the first field: an iPhone opened it and zoomed in.
          data-autofocus
          onClick={onClose}
        >
          ×
        </button>
      </header>
      <ErrorMessage error={move.error} />

      {row.card ? (
        <>
          <div className="sheet-hero">
            <span className="sheet-hero-label">Available to pay</span>
            <strong className="sheet-hero-amount">
              <Money cents={row.envelopeMoney} />
            </strong>
            <span className="sheet-hero-parts">
              Owed <Money cents={asDebt(row.card.owed)} /> · Remaining debt{" "}
              <Money cents={asDebt(row.card.uncovered)} />
            </span>
            <span className="sheet-hero-parts">
              Extra paid <Money cents={row.card.extraPaid.month} /> this month ·{" "}
              <Money cents={row.card.extraPaid.yearToDate} /> this year
            </span>
            {page.payable(row.id) > 0 && (
              <button className="pay-card" type="button" aria-haspopup="dialog" onClick={onPay}>
                Pay card
              </button>
            )}
          </div>
          {row.shortfall > 0 && (
            <p className="short sheet-short">
              Short <Money cents={row.shortfall} />
            </p>
          )}
          <SingleFieldForm
            label="Assign (negative to take back)"
            button="Assign"
            placeholder="0.00"
            onSubmit={(text) => page.assign(row.id, text)}
          />
          <DueDateField
            envelopeName={row.name}
            due={page.dueOf(row.id)}
            month={page.month}
            today={todayIso()}
            onSave={(due) => page.setDue(row.id, due)}
          />
          <SavedPanel saved={row.saved} onRelease={(text) => page.release(row.id, text)} />
          <p className="empty-state">
            Card purchases move money in here from their envelopes; payments to the card (a Transfer
            on both accounts) take it out. Assign here to pay down the remaining debt.
          </p>
        </>
      ) : (
        <>
          <div className="sheet-hero">
            <span className="sheet-hero-label">Remaining this month</span>
            <strong
              className={row.remaining === 0 ? "sheet-hero-amount zero" : "sheet-hero-amount"}
            >
              <Money cents={row.remaining} />
            </strong>
          </div>
          {row.shortfall > 0 && (
            <p className="short sheet-short">
              Short <Money cents={row.shortfall} />
            </p>
          )}

          <MoneyFlow parts={detail.parts} remaining={row.remaining} />

          <PlanLine plan={detail.plan} />

          <div className="sheet-fields">
            <AmountField
              className="sheet-field planned"
              label="Planned"
              envelopeName={row.name}
              cents={row.planned}
              onSave={save(page.setPlanned)}
            />
            {docked ? (
              // Typed; "+50" or "120 + 50" adds to what is there.
              <AmountField
                className="sheet-field"
                label="Assigned"
                envelopeName={row.name}
                cents={row.assigned}
                onSave={save(page.setAssigned)}
              />
            ) : (
              // A phone: the number pad, as in the envelope row.
              <PadAmount
                className="sheet-field pad-field"
                labelClassName="sheet-field-label"
                valueClassName="sheet-field-value"
                label="Assigned"
                envelopeName={row.name}
                cents={row.assigned}
                onSave={(text) => page.setAssigned(row.id, text, true)}
              />
            )}
            <div className="sheet-field">
              <span className="sheet-field-label">Spent</span>
              <span className="sheet-field-value">
                <SpentAmount cents={row.outflow} />
              </span>
            </div>
          </div>
          <ErrorMessage error={error} />
          <DueDateField
            envelopeName={row.name}
            due={page.dueOf(row.id)}
            month={page.month}
            today={todayIso()}
            onSave={(due) => page.setDue(row.id, due)}
          />

          <SavedPanel
            saved={row.saved}
            onRelease={(text) => page.release(row.id, text)}
            savable={page.savable(row.id)}
            onSave={(text) => page.moveToSaved(row.id, text)}
          />

          <GoalPanel
            envelopeName={row.name}
            goal={detail.goal}
            start={page.goalStart(row.id)}
            onSave={(typed) => page.setGoal(row.id, typed)}
            onArchive={page.archiveGoal}
            onDelete={page.deleteGoal}
          />

          <section className="sheet-activity" aria-label={`${row.name} transactions`}>
            <h3>This month&apos;s transactions</h3>
            {detail.activity.length === 0 ? (
              <p className="empty-state">No transactions in this envelope this month.</p>
            ) : (
              <ul>
                {detail.activity.map((item) => (
                  <li key={item.id}>
                    <button
                      className="sheet-activity-row"
                      type="button"
                      aria-label={`Edit ${item.payee || "(no payee)"}, ${formatCents(item.amount)}, ${formatShortDay(item.date)}`}
                      onClick={() => onEditTransaction(item.id)}
                    >
                      <span className="activity-what">
                        {formatShortDay(item.date)} · {item.payee || "(no payee)"}
                        <small>
                          {item.accountName}
                          {item.splitTotal !== null && (
                            <>
                              {" "}
                              · part of a <Money cents={item.splitTotal} /> split
                            </>
                          )}
                        </small>
                        <TagChips tags={item.tags} className="activity-tags" />
                      </span>
                      <strong>
                        <Money cents={item.amount} />
                      </strong>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <button
            className="text-button danger sheet-delete"
            type="button"
            disabled={remove.pending}
            onClick={() => {
              if (
                window.confirm(
                  `Delete the ${row.name} envelope? Money assigned to it returns to Available to Assign.`,
                )
              )
                void remove.run();
            }}
          >
            Delete envelope
          </button>
          <ErrorMessage error={remove.error} />
        </>
      )}
    </div>
  );
}

/** "$300.00 assigned + $20.00 released − $187.06 spent" */
const FLOW_LABELS: Record<RemainingPart["label"], string> = {
  // Moves between envelopes are stored in Assigned too, so the name says both.
  assigned: "Assigned & moved",
  released: "Released from Saved",
  saved: "Moved to Saved",
  refunded: "Refunded",
  spent: "Spent",
};

/** "Money flow this month": the amounts that add up to Remaining, one per line. */
function MoneyFlow({ parts, remaining }: { parts: RemainingPart[]; remaining: number }) {
  return (
    <section className="money-flow" aria-labelledby="money-flow-heading">
      <h3 id="money-flow-heading">Money flow this month</h3>
      <dl>
        {parts.map((part) => (
          <div key={part.label} className="money-flow-line">
            <dt>{FLOW_LABELS[part.label]}</dt>
            <dd>
              {/* Signed and in the text colour: money moved out is not an error. */}
              <span className="money">
                {formatSignedCents(part.subtract ? -part.amount : part.amount)}
              </span>
            </dd>
          </div>
        ))}
        <div className="money-flow-line money-flow-total">
          <dt>Remaining</dt>
          <dd>
            <Money cents={remaining} />
          </dd>
        </div>
      </dl>
    </section>
  );
}

function PlanLine({ plan }: { plan: Detail["plan"] }) {
  if (plan.status === "none") {
    return (
      <p className="plan-line">
        <span>
          Spent <SpentAmount cents={plan.spent} /> · nothing planned this month
        </span>
      </p>
    );
  }
  return (
    <p className={plan.status === "over" ? "plan-line over" : "plan-line"}>
      <span>
        Spent <SpentAmount cents={plan.spent} /> of{" "}
        <strong>
          <Money cents={plan.planned} />
        </strong>{" "}
        planned
      </span>
      <strong className="plan-status">
        {plan.status === "on" ? (
          "On plan"
        ) : (
          <>
            <Money cents={plan.difference} /> {plan.status}
          </>
        )}
      </strong>
    </p>
  );
}

/**
 * A Planned or Assigned amount to type over. Leaving the field or Enter saves
 * (when it changed); Escape puts the current amount back.
 */
function AmountField({
  className,
  label,
  envelopeName,
  cents,
  onSave,
}: {
  className: string;
  label: string;
  envelopeName: string;
  cents: number;
  onSave: (text: string) => Promise<boolean>;
}) {
  const current = centsToInput(cents);
  const [text, setText] = useState(current);
  // Show a new amount when the budget changes (after a save, or elsewhere).
  const [shown, setShown] = useState(current);
  if (shown !== current) {
    setShown(current);
    setText(current);
  }

  const commit = async () => {
    if (text.trim() === current) return;
    if (!(await onSave(text))) setText(current);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void commit();
    } else if (event.key === "Escape") {
      // Only undo the typing; do not close the sheet.
      event.preventDefault();
      setText(current);
    }
  };

  return (
    <label className={className}>
      <span className="sheet-field-label">{label}</span>
      <AmountInput
        className="sheet-field-value"
        aria-label={`${label} amount for ${envelopeName}`}
        value={text}
        onFocus={(event) => event.target.select()}
        onChange={setText}
        onKeyDown={onKeyDown}
        onBlur={() => void commit()}
      />
    </label>
  );
}

/**
 * Saved: purple with sparkles once above $0.00. "Move some into Saved…" shows
 * while there is something left to move in (`savable`; never on a card's
 * payment envelope), "Move some into Remaining…" while something is saved.
 */
function SavedPanel({
  saved,
  onRelease,
  savable = 0,
  onSave,
}: {
  saved: number;
  onRelease: (text: string) => Promise<void>;
  savable?: number;
  onSave?: (text: string) => Promise<void>;
}) {
  // Which way money is being moved: the open form takes its button's place.
  const [moving, setMoving] = useState<"in" | "out" | null>(null);
  /** Moves the amount, then closes the form; a refused amount keeps it open. */
  const move = async (action: (text: string) => Promise<void>, text: string) => {
    await action(text);
    setMoving(null);
  };
  const empty = saved <= 0;
  const canSave = onSave !== undefined && savable > 0;
  return (
    <section className={empty ? "saved-panel empty" : "saved-panel"} aria-label="Saved">
      {!empty && (
        <>
          <svg
            className="saved-panel-star"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path className="sparkle-gold" d={STAR} />
          </svg>
          <svg
            className="saved-panel-star small"
            width="10"
            height="10"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path className="sparkle-lilac" d={STAR} />
          </svg>
        </>
      )}
      <span className="saved-panel-label">Saved</span>
      <strong className="saved-panel-amount">
        <Money cents={saved} />
      </strong>
      <p>
        {empty
          ? `Nothing saved yet. Whatever is left at the end of a month is saved here${canSave ? ", or move some in now" : ""}.`
          : "Set aside in this envelope. It keeps growing until you choose to use it."}
      </p>
      {canSave &&
        (moving === "in" ? (
          <SingleFieldForm
            label="Amount to move into Saved"
            button="Move"
            placeholder="0.00"
            onSubmit={(text) => move(onSave, text)}
          />
        ) : (
          <button className="saved-panel-move" type="button" onClick={() => setMoving("in")}>
            Move some into Saved…
          </button>
        ))}
      {!empty &&
        (moving === "out" ? (
          <SingleFieldForm
            label="Amount to move into Remaining"
            button="Move"
            placeholder="0.00"
            onSubmit={(text) => move(onRelease, text)}
          />
        ) : (
          <button className="saved-panel-move" type="button" onClick={() => setMoving("out")}>
            Move some into Remaining…
          </button>
        ))}
    </section>
  );
}
