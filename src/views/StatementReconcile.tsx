import type { FormEvent } from "react";
import { useAsyncAction } from "../controllers/useAsyncAction";
import type { Budget } from "../controllers/useBudget";
import { useStatementReconcile } from "../controllers/useStatementReconcile";
import { formatCents, formatSignedCents } from "../models/money";
import { formatShortDay } from "../models/month";
import { countOf } from "../models/notices";
import { statementLine, statementName } from "../models/statements";
import type { BudgetData, Transaction } from "../models/types";
import { AmountInput } from "./AmountInput";
import { ErrorMessage, Money } from "./components";

/**
 * Reconcile an account to a bank statement, all in one sheet (the panel on
 * a desktop): the statement's end date and ending balance, then Statement,
 * Reconciled and Difference, then the rows not reconciled yet up to that
 * date to select. Finish is offered only at a $0.00 difference and saves the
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
  const unreconcile = useAsyncAction(r.unreconcile);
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

      {r.hints && (
        <StatementHintsBox
          hints={r.hints}
          endDate={r.endDate}
          off={r.difference !== null && r.difference !== 0}
          pending={unreconcile.pending}
          onTick={(rows) => {
            r.tickRows(rows.map((t) => t.id));
            finish.clearError();
          }}
          onUnreconcile={(rows) => void unreconcile.run(rows.map((t) => t.id))}
        />
      )}
      <ErrorMessage error={unreconcile.error} />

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
            unreconciled (a suggestion above may offer it).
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

/** One row in a suggestion: date, payee and amount. */
function HintRow({ tx }: { tx: Transaction }) {
  return (
    <li>
      <span className="statement-row-date">{formatShortDay(tx.date)}</span>
      <span className="statement-row-payee">{tx.payee || "(no payee)"}</span>
      <Money cents={tx.amount} />
    </li>
  );
}

/**
 * Why the numbers may not match (v0.68.0, statementHints in
 * statements.ts): reconciled rows after the end date, which the statement
 * leaves out; then, while the difference isn't $0.00, rows to select or to
 * unreconcile that would close it exactly, a row whose sign may be
 * backwards, or swapped digits. Display only until a button is tapped.
 */
function StatementHintsBox({
  hints,
  endDate,
  off,
  pending,
  onTick,
  onUnreconcile,
}: {
  hints: NonNullable<ReturnType<typeof useStatementReconcile>["hints"]>;
  endDate: string;
  off: boolean;
  pending: boolean;
  onTick: (rows: Transaction[]) => void;
  onUnreconcile: (rows: Transaction[]) => void;
}) {
  const { later, suggestions, signFlips, swappedDigits } = hints;
  if (!later && !off) return null;
  const explained = suggestions.length > 0 || signFlips.length > 0 || swappedDigits;
  return (
    <section className="statement-hints" aria-label="Why it may not match">
      {later && (
        <div className="statement-hint">
          <p>
            {countOf(later.rows.length, "reconciled transaction")} after {formatShortDay(endDate)} (
            {formatSignedCents(later.total)}) {later.rows.length === 1 ? "belongs" : "belong"} to a
            later statement, so {later.rows.length === 1 ? "it isn’t" : "they aren’t"} counted in
            this one.
          </p>
          <details>
            <summary>Show {later.rows.length === 1 ? "it" : "them"}</summary>
            <ul>
              {later.rows.map((tx) => (
                <HintRow key={tx.id} tx={tx} />
              ))}
            </ul>
            <button
              className="text-button"
              type="button"
              disabled={pending}
              onClick={() => onUnreconcile(later.rows)}
            >
              Mark {later.rows.length === 1 ? "it" : "them"} unreconciled
            </button>
          </details>
        </div>
      )}
      {off && (
        <>
          <h3>{explained ? "Could it be…" : "No row explains the difference"}</h3>
          {!explained && (
            <p className="field-hint">
              No one, two or three rows add up to it. Check each amount against the statement.
            </p>
          )}
          {suggestions.map((s) => (
            <div className="statement-hint" key={`${s.kind}:${s.rows.map((t) => t.id).join("+")}`}>
              <p>
                {s.kind === "tick"
                  ? s.rows.length === 1
                    ? "This row isn’t selected:"
                    : `These ${s.rows.length} rows aren’t selected:`
                  : s.rows.length === 1
                    ? "This row may be marked reconciled by mistake:"
                    : `These ${s.rows.length} rows may be marked reconciled by mistake:`}
              </p>
              <ul>
                {s.rows.map((tx) => (
                  <HintRow key={tx.id} tx={tx} />
                ))}
              </ul>
              <button
                className="text-button"
                type="button"
                disabled={pending}
                onClick={() => (s.kind === "tick" ? onTick(s.rows) : onUnreconcile(s.rows))}
              >
                {s.kind === "tick"
                  ? s.rows.length === 1
                    ? "Select it"
                    : "Select them"
                  : s.rows.length === 1
                    ? "Mark it unreconciled"
                    : "Mark them unreconciled"}
              </button>
            </div>
          ))}
          {signFlips.map((tx) => (
            <div className="statement-hint" key={`sign:${tx.id}`}>
              <p>
                It would match if this row were money {tx.amount < 0 ? "in" : "out"}, not{" "}
                {tx.amount < 0 ? "out" : "in"}. Check its sign on the statement:
              </p>
              <ul>
                <HintRow tx={tx} />
              </ul>
            </div>
          ))}
          {swappedDigits && (
            <p className="statement-hint">
              The difference divides evenly by 9, which often means two digits were swapped in an
              amount ($54.30 typed as $45.30).
            </p>
          )}
        </>
      )}
    </section>
  );
}
