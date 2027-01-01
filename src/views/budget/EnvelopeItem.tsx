import { useState } from "react";
import { messageOf } from "../../controllers/errors";
import type { BudgetPageState as Page } from "../../controllers/useBudgetPage";
import { envelopeLeft, type EnvelopeRow } from "../../models/budgetMath";
import { asDebt, formatCents } from "../../models/money";
import { ErrorMessage, Money, SpentAmount } from "../components";
import { EnvelopeIcon } from "../icons";
import { EditableCell } from "./EditableCell";
import { DueChip } from "./DueDay";
import { SavedCell, SavedLine } from "./SavedCell";

/**
 * One envelope: name, its due day and what is left; then Saved, Planned (tap
 * to edit in place) and Spent. Tapping the top line opens its sheet.
 * Compact rows hide line 2, so Saved then shows under what is left instead.
 * On a desktop it is one table row (name, Saved, Planned, Assigned, Spent,
 * Remaining) and the name shows the envelope in the panel.
 * A goal that still asks for money this month adds a line at the bottom
 * (v0.75.0; not in Compact rows).
 * Tapping what is left opens the move dialog (when some can be moved).
 * A card's payment envelope has Pay card instead (v0.64.0): the button on
 * line 2 and its Available to pay open the transaction form filled in with
 * a payment to the card.
 */
export function EnvelopeItem({
  envelope,
  page,
  onOpen,
  onMove,
  onPay,
  desktop,
  selected,
}: {
  envelope: EnvelopeRow;
  page: Page;
  onOpen: () => void;
  onMove: () => void;
  /** A card's envelope: opens the transaction form filled in with a payment to the card. */
  onPay: () => void;
  desktop: boolean;
  selected: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const card = envelope.card;
  const left = envelopeLeft(envelope);
  const goalLeft = page.goalLeft(envelope.id);

  const save = (action: (id: string, text: string) => Promise<void>) => async (text: string) => {
    setError(null);
    try {
      await action(envelope.id, text);
    } catch (e) {
      setError(messageOf(e));
    }
  };

  const leftClass = left === 0 ? "envelope-left zero" : "envelope-left";
  const leftContent = (
    <>
      <span className="envelope-remaining">
        <Money cents={left} />
      </span>
      <span className="visually-hidden">{card ? " available to pay" : " remaining"}</span>
    </>
  );
  // A card's envelope with money to pay its card: Pay card (this month only).
  const payable = card ? page.payable(envelope.id) : 0;
  // A button when some can be moved out (not a card's envelope, not a past
  // month), or, on a card's envelope, when there is something to pay.
  const leftAmount =
    payable > 0 ? (
      <button
        className={`${leftClass} movable`}
        type="button"
        aria-haspopup="dialog"
        aria-label={`Pay ${envelope.name}: ${formatCents(left)} available to pay`}
        onClick={onPay}
      >
        {leftContent}
      </button>
    ) : page.movable(envelope.id) > 0 ? (
      <button
        className={`${leftClass} movable`}
        type="button"
        aria-haspopup="dialog"
        aria-label={`Move money from ${envelope.name}: ${formatCents(left)} remaining`}
        onClick={onMove}
      >
        {leftContent}
      </button>
    ) : (
      <span className={leftClass}>{leftContent}</span>
    );
  const classes = ["envelope", envelope.inUse ? "" : "unused", selected ? "selected" : ""];

  return (
    <div className={classes.join(" ").trim()}>
      <div className="envelope-head">
        <button
          className="envelope-top"
          type="button"
          aria-haspopup={desktop ? undefined : "dialog"}
          aria-expanded={desktop ? selected : undefined}
          onClick={onOpen}
        >
          <EnvelopeIcon />
          <span className="envelope-title">
            <span className="envelope-name">
              {envelope.name}
              {!envelope.inUse && <small> · not used this month</small>}
            </span>
            <DueChip due={page.due(envelope.id)} />
          </span>
        </button>
        {/* On a desktop, what is left is the row's last column instead. */}
        {!desktop &&
          (card ? (
            leftAmount
          ) : (
            <span className="envelope-left-stack">
              {leftAmount}
              <SavedLine cents={envelope.saved} />
            </span>
          ))}
      </div>

      {/* A card's Available to pay is its amount on the right (on a desktop,
          its first column); line 2 shows only what it cannot yet pay. */}
      {desktop && card && leftAmount}
      {card ? (
        <div className={desktop ? "envelope-cells" : "envelope-cells two"}>
          <span className={card.uncovered > 0 ? "cell debt" : "cell"}>
            <span className="cell-label">Remaining debt</span>{" "}
            <Money cents={asDebt(card.uncovered)} />
          </span>
          {payable > 0 && (
            <button
              className="pay-card"
              type="button"
              aria-haspopup="dialog"
              aria-label={`Pay card: ${envelope.name}`}
              onClick={onPay}
            >
              Pay card
            </button>
          )}
        </div>
      ) : (
        // A phone shows Saved, Planned and Spent (assigning is done from the
        // Available to Assign banner or the sheet); a desktop adds Assigned.
        <div className="envelope-cells">
          <SavedCell cents={envelope.saved} />
          <EditableCell
            className="cell planned"
            label="Planned"
            what="planned"
            envelopeName={envelope.name}
            cents={envelope.planned}
            onSave={save(page.setPlanned)}
          />
          {desktop && (
            // Typed in place; "+50" or "120 + 50" adds to what is there.
            <EditableCell
              className="cell assigned"
              label="Assigned"
              what="assigned"
              envelopeName={envelope.name}
              cents={envelope.assigned}
              onSave={save(page.setAssigned)}
            />
          )}
          <span className={envelope.overPlan ? "cell spent over" : "cell spent"}>
            {/* Orange when over Planned; screen readers hear it in words. */}
            <span className="cell-label">
              Spent{envelope.overPlan && <span className="visually-hidden"> (over Planned)</span>}
            </span>{" "}
            <SpentAmount cents={envelope.outflow} />
          </span>
        </div>
      )}
      {desktop && !card && leftAmount}

      {(envelope.refunded > 0 || envelope.shortfall > 0) && (
        <p className="envelope-extra">
          {envelope.refunded > 0 && (
            <span>
              Refunded <Money cents={envelope.refunded} />
            </span>
          )}
          {envelope.shortfall > 0 && (
            <span className="short">
              Short <Money cents={envelope.shortfall} />
            </span>
          )}
        </p>
      )}
      {goalLeft > 0 && (
        <p className="envelope-goal">
          Goal: <Money cents={goalLeft} /> left to assign
        </p>
      )}
      <ErrorMessage error={error} />
    </div>
  );
}
