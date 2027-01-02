import { useState } from "react";
import { useAsyncAction } from "../../controllers/useAsyncAction";
import {
  type CoverLine,
  type CoverPlan,
  type TransactionEntryState as Entry,
} from "../../controllers/useTransactionEntry";
import {
  leftToCover,
  lineFrom,
  monthNames,
  possessive,
  SAVED,
  suggestedLines,
} from "../../models/coverPlan";
import { formatCents, parseCents } from "../../models/money";
import { formatMonth, monthName } from "../../models/month";
import { AmountInput } from "../AmountInput";
import { ErrorMessage, Money } from "../components";
import { EnvelopePicker } from "../EnvelopePicker";

/**
 * The cover prompt: the transaction would leave its envelope short, or
 * changing or deleting it takes back money an envelope has used. Each line is
 * a place and how much comes from it, like a split (v0.78.0); while money is
 * still short, another empty line follows. It opens filled in when it can be
 * (`suggestedLines`). A card's payment envelope always uses its own Saved
 * first (v0.64.0), so that is a sentence, not a line to change.
 */
export function CoverCard({
  entry,
  plan,
  onNext,
  onDone,
  onBack,
}: {
  entry: Entry;
  plan: CoverPlan;
  /** A split with another short envelope: show its prompt. */
  onNext: (plan: CoverPlan) => void;
  onDone: () => void;
  onBack: () => void;
}) {
  const [lines, setLines] = useState<CoverLine[]>(() => suggestedLines(plan));
  const cover = useAsyncAction(entry.coverAndSave);
  const noWayToCover = plan.places.length === 0;
  const left = leftToCover(plan, lines);
  // What later months have spent of the money needed back (this month's own shortfall aside).
  const spentLater =
    plan.remainingAfter + plan.fromSaved >= 0 ? plan.stillShort - plan.laterGives : 0;
  // The first line that takes more than its place has.
  const over = plan.places.find((place) =>
    lines.some((line) => line.from === place.id && (parseCents(line.amount) ?? 0) > place.has),
  );
  const unfinished = lines.some((line) => (parseCents(line.amount) ?? 0) <= 0);
  const unused = plan.places.some((place) => !lines.some((line) => line.from === place.id));
  // While money is still short, an empty line to choose the next place on.
  const shown = left > 0 && unused ? [...lines, { from: "", amount: "" }] : lines;
  const change = (next: CoverLine[]) => {
    setLines(next);
    cover.clearError();
  };
  /** Chooses a line's place, filled in with the most it can give. */
  const choose = (index: number, from: string) => {
    const others = lines.filter((_, i) => i !== index);
    const line = lineFrom(plan, from, leftToCover(plan, others));
    change(index < lines.length ? lines.map((l, i) => (i === index ? line : l)) : [...lines, line]);
  };
  /** The places a line can choose: not used on another line, the ones that cover it all first. */
  const optionsFor = (index: number) => {
    const others = lines.filter((_, i) => i !== index);
    const need = leftToCover(plan, others);
    const free = plan.places.filter((place) => !others.some((line) => line.from === place.id));
    return [
      ...free.filter((place) => place.has >= need),
      ...free.filter((place) => place.has < need),
    ].map((place) => ({
      value: place.id,
      label: place.name,
      detail: `has ${formatCents(place.has)}`,
    }));
  };
  const deleting = plan.save.kind === "delete";
  const step = plan.covered.length + 1;
  const steps = step + plan.moreShort;

  return (
    <section className="cover-card" aria-labelledby="cover-title" role="alertdialog">
      {steps > 1 && (
        <p className="cover-step">
          Envelope {step} of {steps} to cover
        </p>
      )}
      <h3 id="cover-title">
        {plan.envelopeName} would be <Money cents={plan.shortfall} /> short in{" "}
        {formatMonth(plan.month)}
      </h3>
      {plan.heldBy && (
        <p className="empty-state">
          What {plan.envelopeName} had left in {monthName(plan.month)} was carried into{" "}
          {monthNames(plan.later.map((m) => m.month))}.{" "}
          {plan.laterGives === 0
            ? "It is already spent there."
            : spentLater > 0
              ? `${formatCents(spentLater)} of it is spent and ${formatCents(plan.laterGives)} is still there.`
              : `${formatCents(plan.laterGives)} of it is still there.`}
        </p>
      )}
      <p className="empty-state">Envelopes can’t go negative. Cover the difference:</p>
      {!noWayToCover && (
        <>
          {plan.savedFirst && (
            <p className="cover-saved">
              <Money cents={plan.fromSaved} /> comes from {possessive(plan.envelopeName)} own Saved
              first.
            </p>
          )}
          {shown.map((line, index) => {
            const number = index + (plan.savedFirst ? 0 : 1);
            return plan.savedFirst && line.from === SAVED ? null : (
              <div className="split-line cover-line" key={index}>
                <EnvelopePicker
                  label={`Cover from ${number}`}
                  hideLabel
                  className="split-envelope"
                  placeholder="Choose envelope"
                  value={line.from}
                  options={optionsFor(index)}
                  onChange={(from) => choose(index, from)}
                />
                <AmountInput
                  aria-label={`Amount ${number}`}
                  value={line.amount}
                  placeholder="0.00"
                  disabled={!line.from}
                  onChange={(amount) =>
                    change(lines.map((l, i) => (i === index ? { ...l, amount } : l)))
                  }
                  // An amount of nothing takes its line away.
                  onBlur={() => {
                    if (line.from && !parseCents(line.amount)) {
                      change(lines.filter((_, i) => i !== index));
                    }
                  }}
                />
              </div>
            );
          })}
          <p role="status" className={left === 0 && !over ? "cover-total done" : "cover-total"}>
            {over
              ? `${over.name} has ${formatCents(over.has)}.`
              : left > 0
                ? `${formatCents(left)} still to cover`
                : left < 0
                  ? `${formatCents(-left)} too much`
                  : `Covers all ${formatCents(plan.shortfall)}`}
          </p>
        </>
      )}
      {noWayToCover &&
        (plan.takesBack ? (
          <p className="error-message">
            There isn’t enough money to cover this yet. Assign more to {plan.envelopeName} or add
            income first.
          </p>
        ) : plan.isCardPayment ? (
          // Saving a payment as Uncategorized would hide the cash it spent.
          <p className="error-message">
            There isn’t enough money to cover this payment yet. Assign more to {plan.envelopeName}{" "}
            or add income first, then record the payment.
          </p>
        ) : plan.isCardPurchase ? (
          <p className="error-message">
            There isn’t enough money to cover this. Go back and turn on Put on card debt to carry it
            as card debt, or add income first.
          </p>
        ) : (
          <p className="error-message">
            There isn’t enough money to cover this. Go back and save it as Uncategorized, or add
            income first.
          </p>
        ))}
      <div className="button-row">
        <button
          className="primary-button"
          type="button"
          disabled={cover.pending || noWayToCover || left !== 0 || Boolean(over) || unfinished}
          onClick={async () => {
            const result = await cover.run(plan, lines);
            if (!result.ok) return;
            if (result.value.kind === "cover") onNext(result.value.plan);
            else onDone();
          }}
        >
          {plan.moreShort > 0 ? "Cover and continue" : `Cover and ${deleting ? "delete" : "save"}`}
        </button>
        <button className="secondary-button" type="button" onClick={onBack}>
          Back
        </button>
      </div>
      <ErrorMessage error={cover.error} />
    </section>
  );
}
