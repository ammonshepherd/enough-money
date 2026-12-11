import type { FormEvent } from "react";
import { useAsyncAction } from "../controllers/useAsyncAction";
import type { Budget } from "../controllers/useBudget";
import { useStatementReconcile } from "../controllers/useStatementReconcile";
import { formatCents, formatSignedCents } from "../models/money";
import { formatShortDay } from "../models/month";
import { statementLine, statementName } from "../models/statements";
import type { BudgetData } from "../models/types";
import { AmountInput } from "./AmountInput";
import { ErrorMessage, Money } from "./components";

/**
 * Reconcile an account to a bank statement, all in one sheet (the panel on
 * a desktop): the statement's end date and ending balance, then Statement,
 * Reconciled and Difference, then the rows not reconciled yet up to that
 * date to tick. Finish is offered only at a $0.00 difference and saves the
 * ticks with the statement; Cancel saves nothing. The latest statement
 * shows on top, with Undo.
 */
export function StatementReconcile({
  budget,
  data,
  accountId,
  onDone,
}: {
  budget: Budget;
  data: BudgetData;
  accountId: string;
  onDone: () => void;
}) {
  const r = useStatementReconcile(budget, data, accountId);
  const finish = useAsyncAction(r.finish);
  const undo = useAsyncAction(r.undoLatest);
  if (!r.account) return null;
  const name = r.account.name;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if ((await finish.run()).ok) onDone();
  };
  const allTicked = r.rows.length > 0 && r.ticked.size === r.rows.length;

  return (
    <form className="form statement-form" onSubmit={submit} aria-label={`Reconcile ${name}`}>
      <div className="section-heading">
        <h2>Reconcile {name}</h2>
      </div>
      {r.latest && (
        <section
          className={r.latest.matches ? "statement-latest" : "statement-latest broken"}
          aria-label="Latest statement"
        >
          <p>{statementLine(r.latest, r.isCard)}</p>
          <button
            className="text-button"
            type="button"
            disabled={undo.pending}
            onClick={() => {
              const question = `Undo ${statementName(r.latest!.statement)}? Its transactions stay marked reconciled.`;
              if (window.confirm(question)) void undo.run();
            }}
          >
            Undo this statement
          </button>
          <ErrorMessage error={undo.error} />
        </section>
      )}
      <p className="empty-state">
        Enter your statement&rsquo;s end date and {r.isCard ? "amount owed" : "ending balance"},
        then select each transaction on it until the difference is $0.00.
      </p>
      <label className="field">
        Statement end date
        <input
          type="date"
          value={r.endDate}
          onChange={(e) => {
            r.setEndDate(e.target.value);
            finish.clearError();
          }}
        />
      </label>
      <label className="field">
        {r.isCard ? "Amount owed on the statement" : "Ending balance on the statement"}
        <AmountInput
          value={r.balanceText}
          placeholder="0.00"
          data-autofocus
          onChange={(text) => {
            r.setBalanceText(text);
            finish.clearError();
          }}
        />
      </label>
      {r.startProblem && r.endDate !== "" && <p className="field-hint">{r.startProblem}.</p>}
      {r.badBalance && <p className="field-hint">Enter an amount like 1234.56.</p>}

      <dl className="statement-figures" aria-live="polite">
        <div>
          <dt>Statement</dt>
          <dd>{r.statement === null ? "—" : formatCents(r.statement)}</dd>
        </div>
        <div>
          <dt>{r.isCard ? "Reconciled owed" : "Reconciled"}</dt>
          <dd>{r.reconciled === null ? "—" : formatCents(r.reconciled)}</dd>
        </div>
        <div className={r.difference === 0 ? "statement-difference done" : "statement-difference"}>
          <dt>Difference</dt>
          <dd>
            {r.difference === null
              ? "—"
              : r.difference === 0
                ? "$0.00"
                : formatSignedCents(r.difference)}
          </dd>
        </div>
      </dl>

      {!r.startProblem && (
        <section className="statement-rows" aria-label="Transactions not reconciled yet">
          <div className="statement-rows-head">
            <h3>
              Not reconciled yet <span className="statement-count">({r.rows.length})</span>
            </h3>
            {r.rows.length > 0 && (
              <button
                className="text-button"
                type="button"
                onClick={allTicked ? r.untickAll : r.tickAll}
              >
                {allTicked ? "Deselect all" : "Select all"}
              </button>
            )}
          </div>
          {r.rows.length === 0 ? (
            <p className="empty-state">
              Every transaction up to {formatShortDay(r.endDate)} is reconciled.
            </p>
          ) : (
            <ul>
              {r.rows.map((tx) => (
                <li key={tx.id} className={r.ticked.has(tx.id) ? "ticked" : undefined}>
                  <label>
                    <input
                      type="checkbox"
                      checked={r.ticked.has(tx.id)}
                      onChange={() => {
                        r.toggle(tx.id);
                        finish.clearError();
                      }}
                    />
                    <span className="statement-row-date">{formatShortDay(tx.date)}</span>
                    <span className="statement-row-payee">{tx.payee || "(no payee)"}</span>
                    <Money cents={tx.amount} />
                  </label>
                </li>
              ))}
            </ul>
          )}
          <p className="field-hint">
            Rows already reconciled count by themselves. If one of them is wrong, mark it
            unreconciled in the account&rsquo;s list first.
          </p>
        </section>
      )}

      <div className="form-actions">
        <button className="primary-button" type="submit" disabled={!r.canFinish || finish.pending}>
          Finish
        </button>
        <button className="secondary-button" type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
      <ErrorMessage error={finish.error} />
    </form>
  );
}
