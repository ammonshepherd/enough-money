import type { FormEvent } from "react";
import { useAsyncAction } from "../../controllers/useAsyncAction";
import type { useAccountView } from "../../controllers/useAccountView";
import { formatCents, formatSignedCents } from "../../models/money";
import { formatMonth, formatShortDay } from "../../models/month";
import type { Transaction } from "../../models/types";
import { ErrorMessage } from "../components";

type Batch = NonNullable<ReturnType<typeof useAccountView>["batch"]>;

/** Where a row came from, as the dialog names it. */
const origin = (tx: Transaction) =>
  tx.isTransfer ? "Transfer" : tx.importKey !== null ? "From the bank" : "Typed in";

/**
 * Confirms merging the ticked rows as duplicates (transactionMerge.ts): the
 * one kept with what it will have, and the others, which are voided. When
 * they cannot merge, or the merge would leave something short, it says why
 * and Merge waits.
 */
export function MergeDialog({ batch, onClose }: { batch: Batch; onClose: () => void }) {
  const plan = batch.planMerge();
  const save = useAsyncAction(batch.merge);
  const ready = plan.ok && plan.shortfalls.length === 0;
  const count = plan.ok ? plan.voided.length + 1 : 0;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    if ((await save.run()).ok) onClose();
  };

  return (
    <form className="form batch-dialog merge-dialog" onSubmit={submit}>
      <h2>Merge duplicates</h2>
      {!plan.ok ? (
        <section className="batch-warning" aria-label="Can’t merge">
          <h3>These can’t merge</h3>
          <p>{plan.reason}</p>
        </section>
      ) : (
        <>
          <p>
            The {count} selected transactions are one and the same. One is kept; the others stop
            counting and leave the list, and a bank row among them won’t come back on the next
            import.
          </p>
          <section className="merge-keep" aria-labelledby="merge-keep-title">
            <h3 id="merge-keep-title">Kept</h3>
            <p className="merge-row">
              <span>{plan.merged.payee || "(no payee)"}</span>
              <strong>{formatSignedCents(plan.merged.amount)}</strong>
              <em>
                {formatShortDay(plan.merged.date)} · {plan.mergedCategory} · {origin(plan.keep)}
              </em>
            </p>
            {plan.merged.memo && <p className="merge-memo">{plan.merged.memo}</p>}
          </section>
          <section className="merge-gone" aria-labelledby="merge-gone-title">
            <h3 id="merge-gone-title">Merged into it</h3>
            <ul>
              {plan.voided.map((tx) => (
                <li className="merge-row" key={tx.id}>
                  <span>{tx.payee || "(no payee)"}</span>
                  <strong>{formatSignedCents(tx.amount)}</strong>
                  <em>
                    {formatShortDay(tx.date)} · {origin(tx)}
                  </em>
                </li>
              ))}
            </ul>
          </section>
          {plan.shortfalls.map((s) => (
            <section
              className="batch-warning"
              key={`${s.name}|${s.month}`}
              aria-label={`${s.name} would be short`}
            >
              <h3>
                {s.name === "Available to Assign"
                  ? `This would leave you Over Assigned by ${formatCents(s.short)} in ${formatMonth(s.month)}`
                  : `${s.name} would be ${formatCents(s.short)} short in ${formatMonth(s.month)}`}
              </h3>
              <p>Assign more first, then merge.</p>
            </section>
          ))}
          {plan.statementNote && <p className="notice statement-note">{plan.statementNote}</p>}
        </>
      )}

      <ErrorMessage error={save.error} />
      <button className="primary-button" type="submit" disabled={!ready || save.pending}>
        {plan.ok ? `Merge ${count} transactions` : "Merge"}
      </button>
      <button className="secondary-button" type="button" onClick={onClose}>
        Cancel
      </button>
    </form>
  );
}
