import { useEffect, useRef, useState, type FormEvent } from "react";
import { useAsyncAction } from "../controllers/useAsyncAction";
import type { Budget } from "../controllers/useBudget";
import { useSetup, type Setup } from "../controllers/useSetup";
import { ACCOUNT_KIND_NAMES } from "../models/accounts";
import { formatCents, centsToInput, parseCents } from "../models/money";
import { formatMonth } from "../models/month";
import { SETUP_TEXT, showSetup } from "../models/setup";
import type { BudgetData } from "../models/types";
import { AddAccount } from "./AccountForm";
import { AmountInput } from "./AmountInput";
import { ErrorMessage, Money, Sheet } from "./components";
import { ChevronDownIcon, ChevronUpIcon, TrashIcon } from "./icons";

/**
 * The setup overlay (v0.70.0, see src/models/setup.ts): a brand-new
 * budget's one-time walk-through, over the Budget page. Escape does not
 * close it; only Cancel setup (first screen) or Finish (last) does.
 */
export function SetupOverlay({ budget, data }: { budget: Budget; data: BudgetData }) {
  if (!showSetup(data)) return null;
  return <SetupSheet budget={budget} data={data} />;
}

function SetupSheet({ budget, data }: { budget: Budget; data: BudgetData }) {
  const setup = useSetup(budget, data);
  const text = SETUP_TEXT[setup.screen];
  const last = setup.index === setup.count - 1;
  const finish = useAsyncAction(setup.finish);
  // The income screen saves what is typed before moving on.
  const [income, setIncome] = useState(() =>
    setup.plan.expected === null ? "" : centsToInput(setup.plan.expected),
  );
  const saveIncome = useAsyncAction(async () => {
    await setup.setExpectedIncome(income);
    setup.next();
  });
  const typedIncome = parseCents(income);

  const ready = setup.screen === "income" ? typedIncome !== null && typedIncome > 0 : setup.ready;
  const pending = finish.pending || saveIncome.pending;

  // Each step starts at its top, not where the one before was scrolled to.
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sheet = content.current?.closest("dialog");
    if (sheet) sheet.scrollTop = 0;
  }, [setup.index]);

  const next = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || pending) return;
    if (setup.screen === "income") void saveIncome.run();
    else if (last) void finish.run();
    else setup.next();
  };

  return (
    <Sheet
      open
      label="Set up your budget"
      className="sheet setup-overlay"
      locked
      onClose={() => {}}
    >
      {() => (
        <div className="setup" ref={content}>
          <header className="setup-head">
            <p className="eyebrow">
              Step {setup.index + 1} of {setup.count}
            </p>
            <h2>{text.title}</h2>
            {setup.index === 0 && (
              <p className="setup-intro">
                Let’s set up your budget: a plan for {formatMonth(setup.month)} first, then your
                accounts.
              </p>
            )}
            <p>{text.what}</p>
          </header>

          <form id="setup-step" className="setup-body" onSubmit={next}>
            {setup.screen === "income" && (
              <label className="field">
                Expected income for {formatMonth(setup.month)}
                <AmountInput
                  value={income}
                  placeholder="0.00"
                  data-autofocus
                  onChange={(value) => {
                    setIncome(value);
                    saveIncome.clearError();
                  }}
                />
              </label>
            )}
            <ErrorMessage error={saveIncome.error} />
          </form>
          {setup.screen === "envelopes" && <EnvelopesScreen setup={setup} />}
          {setup.screen === "plan" && <PlanScreen setup={setup} />}
          {setup.screen === "accounts" && <AccountsScreen setup={setup} />}

          {setup.index === 0 && <CancelSetup setup={setup} />}

          <ErrorMessage error={finish.error} />
          <nav className="setup-nav" aria-label="Setup steps">
            {setup.index > 0 && (
              <button className="secondary-button setup-back" type="button" onClick={setup.back}>
                Back
              </button>
            )}
            <button
              className="primary-button setup-next"
              type="submit"
              form="setup-step"
              disabled={!ready || pending}
            >
              {last ? "Finish" : "Next"}
            </button>
          </nav>
        </div>
      )}
    </Sheet>
  );
}

/** The only way out before finishing, on the first screen. */
function CancelSetup({ setup }: { setup: Setup }) {
  const cancel = useAsyncAction(setup.cancel);
  return (
    <div className="setup-cancel">
      <p>
        Joining someone else’s budget, or restoring a backup? Cancel setup, then go to Manage →
        Household or Manage → Restore from Backup.
      </p>
      <button
        className="text-button"
        type="button"
        disabled={cancel.pending}
        onClick={() => void cancel.run()}
      >
        Cancel setup
      </button>
      <ErrorMessage error={cancel.error} />
    </div>
  );
}

/** A name saved when the field is left (or Enter); empty puts the old one back. */
function NameField({
  label,
  name,
  onSave,
}: {
  label: string;
  name: string;
  onSave: (name: string) => Promise<void>;
}) {
  const [text, setText] = useState(name);
  const save = useAsyncAction(onSave);
  const commit = () => {
    if (text.trim() === "") setText(name);
    else if (text.trim() !== name) void save.run(text);
  };
  return (
    <>
      <input
        className="setup-name"
        aria-label={label}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          save.clearError();
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
      <ErrorMessage error={save.error} />
    </>
  );
}

/** A small form that adds a name (an envelope to a group, or a group). */
function AddName({ label, onAdd }: { label: string; onAdd: (name: string) => Promise<void> }) {
  const [text, setText] = useState("");
  const add = useAsyncAction(onAdd);
  return (
    <form
      className="setup-add"
      onSubmit={async (event) => {
        event.preventDefault();
        if ((await add.run(text)).ok) setText("");
      }}
    >
      <input
        aria-label={label}
        placeholder={label}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          add.clearError();
        }}
      />
      <button className="secondary-button" type="submit" disabled={add.pending}>
        Add
      </button>
      <ErrorMessage error={add.error} />
    </form>
  );
}

/** Up, down and delete buttons for one group or envelope. */
function RowTools({
  name,
  onMove,
  onDelete,
}: {
  name: string;
  onMove: (direction: -1 | 1) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const action = useAsyncAction(async (run: () => Promise<void>) => run());
  return (
    <span className="setup-tools">
      <button
        className="icon-button"
        type="button"
        aria-label={`Move ${name} up`}
        disabled={action.pending}
        onClick={() => void action.run(() => onMove(-1))}
      >
        <ChevronUpIcon />
      </button>
      <button
        className="icon-button"
        type="button"
        aria-label={`Move ${name} down`}
        disabled={action.pending}
        onClick={() => void action.run(() => onMove(1))}
      >
        <ChevronDownIcon />
      </button>
      <button
        className="icon-button danger"
        type="button"
        aria-label={`Delete ${name}`}
        disabled={action.pending}
        onClick={() => void action.run(onDelete)}
      >
        <TrashIcon />
      </button>
      <ErrorMessage error={action.error} />
    </span>
  );
}

/** Step 2: the groups and envelopes, starting from the starter ones. */
function EnvelopesScreen({ setup }: { setup: Setup }) {
  return (
    <div className="setup-groups">
      {setup.groups.map((group) => (
        <section key={group.id} className="setup-group" aria-label={group.name}>
          <div className="setup-row setup-group-row">
            <NameField
              key={group.name}
              label={`Group name: ${group.name}`}
              name={group.name}
              onSave={(name) => setup.renameGroup(group.id, name)}
            />
            <RowTools
              name={group.name}
              onMove={(direction) => setup.moveGroup(group.id, direction)}
              onDelete={async () => {
                const count = group.envelopes.length;
                const question =
                  count === 0
                    ? `Delete ${group.name}?`
                    : `Delete ${group.name} and its ${count === 1 ? "envelope" : `${count} envelopes`}?`;
                if (window.confirm(question)) await setup.deleteGroup(group.id);
              }}
            />
          </div>
          <ul className="setup-envelopes">
            {group.envelopes.map((envelope) => (
              <li key={envelope.id} className="setup-row">
                <NameField
                  key={envelope.name}
                  label={`Envelope name: ${envelope.name}`}
                  name={envelope.name}
                  onSave={(name) => setup.renameEnvelope(envelope.id, name)}
                />
                <RowTools
                  name={envelope.name}
                  onMove={(direction) => setup.moveEnvelope(envelope.id, direction)}
                  onDelete={() => setup.deleteEnvelope(envelope.id)}
                />
              </li>
            ))}
          </ul>
          <AddName
            label={`New envelope in ${group.name}`}
            onAdd={(name) => setup.addEnvelope(group.id, name)}
          />
        </section>
      ))}
      <AddName label="New group" onAdd={setup.addGroup} />
    </div>
  );
}

/** One envelope's Planned, saved when the field is left (or Enter). */
function PlannedField({
  setup,
  envelopeId,
  name,
  planned,
}: {
  setup: Setup;
  envelopeId: string;
  name: string;
  planned: number;
}) {
  const shown = planned === 0 ? "" : centsToInput(planned);
  const [text, setText] = useState(shown);
  const save = useAsyncAction((value: string) => setup.setPlanned(envelopeId, value || "0"));
  const commit = async () => {
    if (text === shown) return;
    if (!(await save.run(text)).ok) return;
  };
  return (
    <li className="setup-plan-row">
      <label className="setup-plan-name" htmlFor={`planned-${envelopeId}`}>
        {name}
      </label>
      <AmountInput
        id={`planned-${envelopeId}`}
        aria-label={`Planned for ${name}`}
        value={text}
        placeholder="0.00"
        onChange={(value) => {
          setText(value);
          save.clearError();
        }}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
      />
      <ErrorMessage error={save.error} />
    </li>
  );
}

/** Step 3: Planned for each envelope, until Left to plan is $0.00. */
function PlanScreen({ setup }: { setup: Setup }) {
  const { plan } = setup;
  const left = plan.left ?? 0;
  return (
    <div className="setup-plan">
      <p className={left < 0 ? "setup-left over" : "setup-left"} role="status">
        <span>
          Planned <Money cents={plan.planned} /> of <Money cents={plan.expected ?? 0} />
        </span>
        <strong>
          {left < 0 ? `Over planned ${formatCents(-left)}` : `${formatCents(left)} left to plan`}
        </strong>
      </p>
      {setup.planGroups.map((group) => (
        <section key={group.id} className="setup-group" aria-label={group.name}>
          <h3>{group.name}</h3>
          <ul className="setup-plan-list">
            {group.envelopes.map((row) => (
              <PlannedField
                key={row.id}
                setup={setup}
                envelopeId={row.id}
                name={row.name}
                planned={row.planned}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Step 4: the accounts added so far, and the Add an account form. */
function AccountsScreen({ setup }: { setup: Setup }) {
  const added = setup.accounts.openAccounts;
  return (
    <div className="setup-accounts">
      {added.length > 0 && (
        <ul className="setup-account-list" aria-label="Accounts added">
          {added.map((account) => (
            <AddedAccount
              key={account.id}
              name={account.name}
              kind={ACCOUNT_KIND_NAMES[account.kind]}
              balance={account.balance}
              onRemove={() => setup.removeAccount(account.id)}
            />
          ))}
        </ul>
      )}
      {added.some((a) => a.kind === "credit_card") && (
        <p className="setup-note">
          Each credit card gets its own envelope. What the card owes is paid down by assigning money
          to that envelope.
        </p>
      )}
      <AddAccount page={setup.accounts} />
    </div>
  );
}

/** An account added on step 4, with Remove to take it back. */
function AddedAccount({
  name,
  kind,
  balance,
  onRemove,
}: {
  name: string;
  kind: string;
  balance: number;
  onRemove: () => Promise<void>;
}) {
  const remove = useAsyncAction(onRemove);
  return (
    <li>
      <span className="setup-account-name">
        <strong>{name}</strong> {kind}
      </span>
      <Money cents={balance} />
      <button
        className="icon-button danger"
        type="button"
        aria-label={`Remove ${name}`}
        disabled={remove.pending}
        onClick={() => {
          if (window.confirm(`Remove ${name}?`)) void remove.run();
        }}
      >
        <TrashIcon />
      </button>
      <ErrorMessage error={remove.error} />
    </li>
  );
}
