import { useState, type FormEvent } from "react";
import { useAsyncAction } from "../controllers/useAsyncAction";
import { TO_AVAILABLE, TO_SAVED, type BudgetPageState as Page } from "../controllers/useBudgetPage";
import type { EnvelopeRow } from "../models/budgetMath";
import { centsToInput, formatCents } from "../models/money";
import { ErrorMessage, Money } from "./components";
import { EnvelopePicker, type PickerOption } from "./EnvelopePicker";
import { AmountInput } from "./AmountInput";

/**
 * Opened by tapping what is left in an envelope row: moves some of it to
 * its own Saved (v0.73.0; Assigned stays as it is), to another envelope, or
 * back to Available to Assign. For those two the envelope's Assigned goes
 * down by the amount, and the other envelope's goes up. The
 * amount comes first, as in the transaction form (v0.71.2).
 */
export function MoveFromEnvelope({
  page,
  from,
  onDone,
}: {
  page: Page;
  from: EnvelopeRow;
  onDone: () => void;
}) {
  const most = page.movable(from.id);
  const [toId, setToId] = useState("");
  const [amount, setAmount] = useState(() => centsToInput(most));
  const toSaved = toId === TO_SAVED;
  const save = useAsyncAction(page.moveFromEnvelope);
  const options: PickerOption[] = [
    {
      value: TO_SAVED,
      label: `Saved, in ${from.name}`,
      detail: `has ${formatCents(from.saved)}`,
    },
    {
      value: TO_AVAILABLE,
      label: "Available to Assign",
      detail: `has ${formatCents(Math.max(0, page.view.availableToAssign))}`,
    },
    ...page.moveChoices(from.id).map(({ id, name, group, row }) => ({
      value: id,
      label: name,
      group,
      detail: `has ${formatCents(row.card ? row.envelopeMoney : row.remaining)}`,
    })),
  ];

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const result = await save.run(from.id, toId, amount);
    if (result.ok) onDone();
  };

  return (
    <form className="form assign-form" onSubmit={submit} aria-label="Move money">
      <div className="section-heading">
        <h2>Move from {from.name}</h2>
      </div>
      <p className="assign-form-note">
        <Money cents={toSaved ? page.savable(from.id) : most} /> can be moved.{" "}
        {toSaved
          ? "It stays in this envelope, and its Assigned stays the same."
          : "Its Assigned goes down by the amount."}
      </p>
      <label className="field">
        Amount to move
        <AmountInput
          value={amount}
          placeholder="0.00"
          data-autofocus
          onChange={(text) => {
            setAmount(text);
            save.clearError();
          }}
        />
      </label>
      <EnvelopePicker
        label="Move to"
        value={toId}
        options={options}
        onChange={(id) => {
          setToId(id);
          save.clearError();
        }}
      />
      <ErrorMessage error={save.error} />
      <div className="assign-form-actions">
        <button className="primary-button" type="submit" disabled={save.pending}>
          Move
        </button>
        <button className="text-button" type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
