import { useState, type FormEvent } from "react";
import { useAsyncAction } from "../controllers/useAsyncAction";
import type { Budget } from "../controllers/useBudget";
import {
  usePayees,
  type MergePlan,
  type PayeeRow,
  type RenamePlan,
} from "../controllers/usePayees";
import { messageOf } from "../controllers/errors";
import { MAX_PAYEE_NAME } from "../models/payees";
import type { BudgetData } from "../models/types";
import { ErrorMessage, Sheet } from "./components";

/** How many payees the list shows before "Show more". */
const PAGE = 50;

const transactions = (n: number) => `${n} ${n === 1 ? "transaction" : "transactions"}`;

/** What a merge will do, said before it is done. */
function mergeSummary(plan: MergePlan, chosen: number): string {
  const joins =
    plan.payees.length > chosen ? ` “${plan.keep.name}” is already a payee and joins in.` : "";
  const named = plan.uses > 0 ? ` ${transactions(plan.uses)} will be named “${plan.name}”.` : "";
  return `${plan.payees.length} payees become one.${joins}${named}`;
}

/** Manage → Payees: the household’s saved payees (the form's suggestions). */
export function PayeeSettings({ budget, data }: { budget: Budget; data: BudgetData }) {
  const page = usePayees(budget, data);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  // One row at a time is renamed in place (tap its name).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [tickedIds, setTickedIds] = useState<ReadonlySet<string>>(new Set());
  const [mergingTicked, setMergingTicked] = useState(false);
  const remove = useAsyncAction(page.deletePayee);
  const matches = page.filter(query);
  const visible = matches.slice(0, shown);
  // Ticks survive a search; a payee gone from the list drops out.
  const ticked = page.payees.filter((p) => tickedIds.has(p.id));

  const tick = (id: string, on: boolean) => {
    const next = new Set(tickedIds);
    if (on) next.add(id);
    else next.delete(id);
    setTickedIds(next);
    if (next.size < 2) setMergingTicked(false);
  };
  const clearTicks = () => {
    setTickedIds(new Set());
    setMergingTicked(false);
  };

  return (
    <section className="list-card" aria-labelledby="payees-title">
      <div className="section-heading">
        <h2 id="payees-title">Payees</h2>
        <span className="section-count">{page.payees.length}</span>
      </div>
      <p className="empty-state">
        Payees typed in a transaction are saved here and suggested the next time you type one. Tap a
        name to rename it (on its transactions too). Select two or more to merge them into one name.
        Deleting one only stops suggesting it.
      </p>

      {page.payees.length > 0 && (
        <label className="field">
          Find a payee
          <input
            type="search"
            value={query}
            placeholder="Type part of a name"
            onChange={(e) => {
              setQuery(e.target.value);
              setShown(PAGE);
            }}
          />
        </label>
      )}

      <p className="visually-hidden" aria-live="polite">
        {ticked.length > 0 ? `${ticked.length} selected` : ""}
      </p>
      {ticked.length > 0 && (
        <div className="selection-bar payee-bar" role="toolbar" aria-label="Selected payees">
          <p className="selection-summary">
            <strong>{ticked.length} selected</strong>
            {ticked.length < 2 && <span>Select another to merge</span>}
          </p>
          {ticked.length >= 2 && (
            <button
              className="selection-action"
              type="button"
              aria-haspopup="dialog"
              onClick={() => setMergingTicked(true)}
            >
              Merge…
            </button>
          )}
          <button
            className="selection-clear"
            type="button"
            aria-label="Deselect all payees"
            onClick={clearTicks}
          >
            ×
          </button>
        </div>
      )}
      {/* The merge opens over the list, wherever the list is scrolled to. */}
      <Sheet
        open={mergingTicked && ticked.length >= 2}
        label="Merge payees"
        onClose={() => setMergingTicked(false)}
      >
        {() => (
          <MergeTicked
            ticked={ticked}
            plan={page.planMerge}
            onSave={page.mergePayees}
            onDone={(merged) => (merged ? clearTicks() : setMergingTicked(false))}
          />
        )}
      </Sheet>

      {page.payees.length > 0 && matches.length === 0 && (
        <p className="empty-state">No payee matches “{query.trim()}”.</p>
      )}

      {visible.length > 0 && (
        <ul className="item-list" aria-label="Payees">
          {visible.map((payee) =>
            payee.id === editingId ? (
              <li className="item payee-edit" key={payee.id}>
                <PayeeEditor
                  payee={payee}
                  plan={(name) => page.planRename(payee.id, name)}
                  onSave={(name) => page.renamePayee(payee.id, name)}
                  onDone={() => setEditingId(null)}
                />
              </li>
            ) : (
              <li className={tickedIds.has(payee.id) ? "item selected" : "item"} key={payee.id}>
                <span className="item-title payee-tick">
                  <input
                    type="checkbox"
                    checked={tickedIds.has(payee.id)}
                    aria-label={`Select payee ${payee.name}`}
                    onChange={(e) => tick(payee.id, e.target.checked)}
                  />
                  <button
                    className="payee-name"
                    type="button"
                    aria-label={`Rename payee ${payee.name}`}
                    onClick={() => setEditingId(payee.id)}
                  >
                    {payee.name}
                  </button>
                </span>
                <span className="tag-actions">
                  <button
                    className="text-button danger"
                    type="button"
                    aria-label={`Delete payee ${payee.name}`}
                    disabled={remove.pending}
                    onClick={() => {
                      const keep =
                        payee.uses > 0 ? ` Its ${transactions(payee.uses)} keep the name.` : "";
                      if (window.confirm(`Stop suggesting “${payee.name}”?${keep}`)) {
                        void remove.run(payee.id);
                      }
                    }}
                  >
                    Delete
                  </button>
                </span>
                <span className="item-detail">
                  {payee.uses === 0 ? "No transactions" : transactions(payee.uses)}
                </span>
              </li>
            ),
          )}
        </ul>
      )}
      {matches.length > shown && (
        <button className="secondary-button" type="button" onClick={() => setShown(shown + PAGE)}>
          Show {Math.min(PAGE, matches.length - shown)} more ({matches.length - shown} left)
        </button>
      )}
      <ErrorMessage error={remove.error} />
    </section>
  );
}

/** Renaming a payee, in place of its row. */
function PayeeEditor({
  payee,
  plan,
  onSave,
  onDone,
}: {
  payee: PayeeRow;
  plan: (name: string) => RenamePlan;
  onSave: (name: string) => Promise<void>;
  onDone: () => void;
}) {
  const [name, setName] = useState(payee.name);
  const save = useAsyncAction(async (typed: string) => {
    const { name: clean, mergeInto } = plan(typed);
    // Nothing to change; a merge not confirmed keeps the editor open.
    if (clean === payee.name) return true;
    if (mergeInto) {
      const all = payee.uses + mergeInto.uses;
      const question = `“${mergeInto.name}” is already a payee. Merge “${payee.name}” into it?${
        all > 0 ? ` ${transactions(all)} will be named “${clean}”.` : ""
      }`;
      if (!window.confirm(question)) return false;
    }
    await onSave(clean);
    return true;
  });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const result = await save.run(name);
    if (result.ok && result.value) onDone();
  };

  return (
    <form className="form" onSubmit={submit} aria-label={`Rename payee ${payee.name}`}>
      <label className="field">
        Name
        <input
          value={name}
          maxLength={MAX_PAYEE_NAME}
          autoFocus
          onChange={(e) => {
            setName(e.target.value);
            save.clearError();
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              onDone();
            }
          }}
        />
      </label>
      {payee.uses > 0 && (
        <p className="empty-state">Also renames it on its {transactions(payee.uses)}.</p>
      )}
      <div className="form-actions">
        <button className="primary-button" type="submit" disabled={save.pending}>
          Save
        </button>
        <button className="secondary-button" type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
      <ErrorMessage error={save.error} />
    </form>
  );
}

/** Merging the ticked payees into one name: one of theirs, or a new one. */
function MergeTicked({
  ticked,
  plan,
  onSave,
  onDone,
}: {
  ticked: PayeeRow[];
  plan: (payeeIds: string[], name: string) => MergePlan;
  onSave: (payeeIds: string[], name: string) => Promise<void>;
  onDone: (merged: boolean) => void;
}) {
  // The most used name is chosen first; "" = another name, typed.
  const [choice, setChoice] = useState(() => ticked.toSorted((a, b) => b.uses - a.uses)[0]!.id);
  const [other, setOther] = useState("");
  const ids = ticked.map((p) => p.id);
  const chosen = ticked.find((p) => p.id === choice);
  const name = chosen ? chosen.name : other;
  // Ids with the kept payee first, so a new name keeps it.
  const order = chosen ? [chosen.id, ...ids.filter((id) => id !== chosen.id)] : ids;
  let summary: string;
  try {
    summary = mergeSummary(plan(order, name), ticked.length);
  } catch (error) {
    summary = chosen || other.trim() ? messageOf(error) : "Type the name they will all take.";
  }
  const save = useAsyncAction(onSave);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const result = await save.run(order, name);
    if (result.ok) onDone(true);
  };

  return (
    <form className="form payee-merge" onSubmit={submit} aria-label="Merge selected payees">
      <header className="sheet-header">
        <div>
          <span className="sheet-eyebrow">Payees</span>
          <h2>Merge {ticked.length} payees</h2>
        </div>
        <button
          className="sheet-close"
          type="button"
          aria-label="Close"
          onClick={() => onDone(false)}
        >
          ×
        </button>
      </header>
      <fieldset className="payee-merge-choices">
        <legend>Name they will all take</legend>
        {ticked.map((p) => (
          <label className="payee-merge-choice" key={p.id}>
            <input
              type="radio"
              name="payee-merge-name"
              checked={choice === p.id}
              onChange={() => {
                setChoice(p.id);
                save.clearError();
              }}
            />
            <span>{p.name}</span>
            <span className="item-detail">
              {p.uses === 0 ? "No transactions" : transactions(p.uses)}
            </span>
          </label>
        ))}
        <label className="payee-merge-choice">
          <input
            type="radio"
            name="payee-merge-name"
            checked={choice === ""}
            onChange={() => {
              setChoice("");
              save.clearError();
            }}
          />
          <span>Another name</span>
        </label>
        {choice === "" && (
          <label className="field">
            New name
            <input
              value={other}
              maxLength={MAX_PAYEE_NAME}
              autoFocus
              onChange={(e) => {
                setOther(e.target.value);
                save.clearError();
              }}
            />
          </label>
        )}
      </fieldset>
      <p className="empty-state" aria-live="polite">
        {summary}
      </p>
      <div className="form-actions">
        <button
          className="primary-button"
          type="submit"
          disabled={save.pending || (!chosen && !other.trim())}
        >
          Merge
        </button>
        <button className="text-button" type="button" onClick={() => onDone(false)}>
          Cancel
        </button>
      </div>
      <ErrorMessage error={save.error} />
    </form>
  );
}
