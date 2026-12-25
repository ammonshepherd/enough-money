import { useEffect, useRef, useState } from "react";
import type { Budget } from "../controllers/useBudget";
import {
  blankTransactionForm,
  useEnvelopeRemaining,
  useTransactionEntry,
  type CoverPlan,
  type TransactionForm,
} from "../controllers/useTransactionEntry";
import type { BudgetData } from "../models/types";
import { Sheet } from "./components";
import { focusMarked } from "./focusMarked";
import { PlusIcon } from "./icons";
import { CoverCard } from "./transactions/CoverCard";
import { TransactionEditor } from "./transactions/TransactionEditor";

/**
 * The transaction form, then the cover prompt if saving or deleting would
 * leave an envelope negative. Shown in TransactionDialog, for adding and for editing.
 */
export function TransactionEntry({
  budget,
  data,
  initial,
  heading,
  onDone,
  onCancel,
  canDelete = false,
  focusAmount = false,
}: {
  budget: Budget;
  data: BudgetData;
  initial: TransactionForm;
  heading: string;
  onDone: () => void;
  onCancel: () => void;
  /** Set when editing: shows a Delete button. Deleting calls onDone too. */
  canDelete?: boolean;
  /** Adding: Amount takes the focus when the form opens. */
  focusAmount?: boolean;
}) {
  const entry = useTransactionEntry(budget, data);
  const [form, setForm] = useState(initial);
  const [plan, setPlan] = useState<CoverPlan | null>(null);
  const remaining = useEnvelopeRemaining(data, form.date);

  if (entry.openAccounts.length === 0) {
    return (
      <p className="notice">
        <a href="#accounts" onClick={onCancel}>
          Add an account
        </a>{" "}
        before entering transactions.
      </p>
    );
  }
  return plan ? (
    <CoverCard
      // A new card per short envelope, so its choice starts fresh.
      key={`${plan.envelopeId}-${plan.covered.length}`}
      entry={entry}
      plan={plan}
      onNext={setPlan}
      onDone={onDone}
      onBack={() => setPlan(null)}
    />
  ) : (
    <TransactionEditor
      entry={entry}
      heading={heading}
      form={form}
      setForm={setForm}
      remaining={remaining}
      onSaved={onDone}
      onNeedsCover={setPlan}
      onCancel={onCancel}
      canDelete={canDelete}
      focusAmount={focusAmount}
    />
  );
}

/**
 * A modal dialog holding TransactionEntry. `open` is controlled by the
 * caller; Escape, Cancel, saving and deleting all call onClose.
 */
export function TransactionDialog({
  budget,
  data,
  open,
  heading,
  initial,
  onClose,
  canDelete = false,
}: {
  budget: Budget;
  data: BudgetData;
  open: boolean;
  heading: string;
  initial: () => TransactionForm;
  onClose: () => void;
  /** Set when editing: shows a Delete button. */
  canDelete?: boolean;
}) {
  return (
    <Sheet open={open} label={heading} onClose={onClose}>
      {() => (
        <TransactionEntry
          budget={budget}
          data={data}
          initial={initial()}
          heading={heading}
          onDone={onClose}
          onCancel={onClose}
          focusAmount={!canDelete}
          canDelete={canDelete}
        />
      )}
    </Sheet>
  );
}

/**
 * The round + button in the bottom-right corner (Budget and Accounts, on a
 * phone). It opens the transaction form in a modal dialog, starting in the
 * account open on Accounts; its Account picker offers every open account.
 * On a desktop, Add transaction sits in the panel on the right instead
 * (SidePanel's onAdd, then PanelAddTransaction).
 */
export function AddTransactionButton({
  budget,
  data,
  accountId = null,
}: {
  budget: Budget;
  data: BudgetData;
  /** The account open on Accounts: a new transaction starts in it. */
  accountId?: string | null;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        className="fab"
        type="button"
        aria-label="Add transaction"
        title="Add transaction"
        onClick={() => setOpen(true)}
      >
        <PlusIcon />
      </button>
      <TransactionDialog
        budget={budget}
        data={data}
        open={open}
        heading="Add a transaction"
        initial={() => blankTransactionForm(data, accountId)}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

/**
 * Adding a transaction in the desktop panel on the right: the form, starting
 * in the open account (any open account can be picked). Saving, Cancel and
 * Escape close it; Amount has the focus to start.
 */
export function PanelAddTransaction({
  budget,
  data,
  accountId,
  initial: filled,
  heading = "Add a transaction",
  onClose,
}: {
  budget: Budget;
  data: BudgetData;
  /** The account open on Accounts; null elsewhere. */
  accountId: string | null;
  /** A form already filled in (Pay card); otherwise a blank one. */
  initial?: TransactionForm;
  heading?: string;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [initial] = useState(() => filled ?? blankTransactionForm(data, accountId));

  useEffect(() => {
    focusMarked(box.current);
  }, []);

  return (
    <div
      ref={box}
      className="panel-edit"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <TransactionEntry
        budget={budget}
        data={data}
        initial={initial}
        heading={heading}
        onDone={onClose}
        onCancel={onClose}
        focusAmount
      />
    </div>
  );
}
