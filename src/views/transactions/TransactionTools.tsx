import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useAsyncAction } from "../../controllers/useAsyncAction";
import type { useAccountView } from "../../controllers/useAccountView";
import { formatSignedCents } from "../../models/money";
import { fittingCount } from "../../models/toolbarFit";
import type { Transaction } from "../../models/types";
import { ErrorMessage, Money, Sheet } from "../components";
import {
  BankIcon,
  BankOffIcon,
  CalendarIcon,
  EnvelopeLineIcon,
  MergeIcon,
  MoreIcon,
  MoveIcon,
  PersonIcon,
  TagIcon,
  TrashIcon,
} from "../icons";
import { TagChip } from "../Tags";
import { batchHeading } from "../../models/batchEdits";
import { BatchDialog, type BatchKind } from "./BatchDialog";
import { MergeDialog } from "./MergeDialog";

type View = ReturnType<typeof useAccountView>;

/** One thing to do with the ticked rows: a button on the bar, or under More. */
type Tool = {
  key: string;
  /** Its full name: under More, and what screen readers hear on the bar. */
  label: string;
  /** The one word shown under its icon on the bar (part of `label`). */
  short: string;
  icon: ReactNode;
  run: () => void;
  disabled?: boolean;
  /** Tags: whether its editor under the bar is open. */
  expanded?: boolean;
};

/**
 * Ticked rows (two rows since v0.62.2): first how many, their total and ×;
 * then what to do with them, each a small icon over one word, as many as fit on
 * one line, the rest under More. Mark reconciled / unreconciled, Tags
 * (adds a tag to every ticked row or takes it off them), and in an open
 * account Envelope (not on a tracking account), Payee (v0.67.0), Change
 * date, Move, Merge (two or more, as duplicates) and Delete,
 * each confirmed in a dialog (BatchDialog, MergeDialog). The count is always in the page (visually hidden), so
 * screen readers hear it change.
 */
/** A dialog the bar opens: a batch action (from the first selected row's date) or Merge. */
export type BarJob = { kind: BatchKind; firstDate: string } | { kind: "merge" };

export function SelectionBar({
  view,
  onOpen,
}: {
  view: View;
  /**
   * Desktop (v0.68.1): the page shows the dialog in its right-hand panel
   * instead of over the page, so the list stays in view beside it.
   */
  onOpen?: (job: BarJob) => void;
}) {
  const reconcile = useAsyncAction(view.setReconciled);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [batchKind, setBatchKind] = useState<BatchKind | null>(null);
  const [mergeOpen, setMergeOpen] = useState(false);
  const batch = view.batch;
  // The dialog starts from the first ticked row's date (kept while it is open).
  const [firstDate, setFirstDate] = useState("");
  const openBatch = (kind: BatchKind) => {
    const first = view.days
      .flatMap((d) => d.rows)
      .concat(view.flatRows?.map((f) => f.row) ?? [])
      .find((r) => view.selected.has(r.tx.id));
    if (onOpen) return onOpen({ kind, firstDate: first?.tx.date ?? "" });
    setFirstDate(first?.tx.date ?? "");
    setBatchKind(kind);
  };
  const openMerge = () => (onOpen ? onOpen({ kind: "merge" }) : setMergeOpen(true));

  const tools: Tool[] = [];
  if (view.canReconcile)
    tools.push({
      key: "reconcile",
      label: "Mark reconciled",
      short: "Reconcile",
      icon: <BankIcon />,
      disabled: reconcile.pending,
      run: () => void reconcile.run(true),
    });
  if (view.canUnreconcile)
    tools.push({
      key: "unreconcile",
      label: "Mark unreconciled",
      short: "Unreconcile",
      icon: <BankOffIcon />,
      disabled: reconcile.pending,
      run: () => {
        const warning = view.unreconcileWarning();
        if (!warning || window.confirm(warning)) void reconcile.run(false);
      },
    });
  tools.push({
    key: "tags",
    label: "Tags",
    short: "Tags",
    icon: <TagIcon />,
    expanded: tagsOpen,
    run: () => setTagsOpen(!tagsOpen),
  });
  if (batch) {
    if (batch.canEnvelope)
      tools.push({
        key: "envelope",
        label: "Put in an envelope",
        short: "Envelope",
        icon: <EnvelopeLineIcon />,
        run: () => openBatch("envelope"),
      });
    tools.push({
      key: "payee",
      label: "Change payee",
      short: "Payee",
      icon: <PersonIcon />,
      run: () => openBatch("payee"),
    });
    tools.push({
      key: "redate",
      label: "Change date",
      short: "Date",
      icon: <CalendarIcon />,
      run: () => openBatch("redate"),
    });
    if (batch.moveTargets.length > 0)
      tools.push({
        key: "move",
        label: "Move",
        short: "Move",
        icon: <MoveIcon />,
        run: () => openBatch("move"),
      });
    if (view.selectedCount >= 2)
      tools.push({
        key: "merge",
        label: "Merge duplicates",
        short: "Merge",
        icon: <MergeIcon />,
        run: openMerge,
      });
    tools.push({
      key: "delete",
      label: "Delete",
      short: "Delete",
      icon: <TrashIcon />,
      run: () => openBatch("delete"),
    });
  }

  const line = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLDivElement>(null);
  const shown = useFittingCount(
    line,
    ruler,
    tools.length,
    tools.map((t) => t.key).join(),
    view.selectedCount > 0,
  );
  const more = tools.slice(shown);

  const text =
    view.selectedCount > 0
      ? `${view.selectedCount} selected, ${formatSignedCents(view.selectedTotal)}`
      : "";
  return (
    <>
      <p className="visually-hidden" aria-live="polite">
        {text}
      </p>
      {view.selectedCount > 0 && (
        <div
          className="selection-bar tx-selection"
          role="toolbar"
          aria-label="Selected transactions"
        >
          <div className="tx-selection-head">
            <p className="selection-summary">
              <span>{view.selectedCount} selected</span>
              <strong>{formatSignedCents(view.selectedTotal)}</strong>
            </p>
            <button
              className="selection-clear"
              type="button"
              aria-label="Clear selection"
              onClick={() => {
                reconcile.clearError();
                setTagsOpen(false);
                view.clearSelection();
              }}
            >
              ×
            </button>
          </div>
          <div className="tx-selection-tools" ref={line}>
            {tools.slice(0, shown).map((tool) => (
              <button
                key={tool.key}
                className="tx-tool"
                type="button"
                disabled={tool.disabled}
                aria-expanded={tool.expanded}
                aria-controls={tool.expanded === undefined ? undefined : "selection-tags"}
                aria-label={tool.label}
                onClick={tool.run}
              >
                {tool.icon}
                <span>{tool.short}</span>
              </button>
            ))}
            {more.length > 0 && <MoreTools tools={more} />}
          </div>
          {/* Every button, unseen, so their widths are known (useFittingCount). */}
          <div className="tx-selection-ruler" ref={ruler} aria-hidden="true" inert>
            {tools.map((tool) => (
              <span key={tool.key} className="tx-tool">
                {tool.icon}
                <span>{tool.short}</span>
              </span>
            ))}
            <span className="tx-tool">
              <MoreIcon />
              <span>More</span>
            </span>
          </div>
          <ErrorMessage error={reconcile.error} />
          {tagsOpen && <SelectionTags view={view} />}
        </div>
      )}
      {batch && (
        <Sheet
          open={batchKind !== null}
          label={batchKind ? batchHeading(batchKind) : "Change selected transactions"}
          onClose={() => setBatchKind(null)}
        >
          {() => (
            <BatchDialog
              batch={batch}
              kind={batchKind!}
              firstDate={firstDate}
              onClose={() => setBatchKind(null)}
            />
          )}
        </Sheet>
      )}
      {batch && (
        <Sheet open={mergeOpen} label="Merge duplicates" onClose={() => setMergeOpen(false)}>
          {() => <MergeDialog batch={batch} onClose={() => setMergeOpen(false)} />}
        </Sheet>
      )}
    </>
  );
}

/**
 * How many tools fit on the bar's line: measures the line and the unseen
 * copy of every button, again whenever the line changes size or the tools
 * change (`key`). Before the first measure, all of them.
 */
function useFittingCount(
  line: RefObject<HTMLDivElement | null>,
  ruler: RefObject<HTMLDivElement | null>,
  total: number,
  key: string,
  showing: boolean,
) {
  const [count, setCount] = useState(total);
  useLayoutEffect(() => {
    const row = line.current;
    const copies = ruler.current;
    if (!row || !copies) return;
    const measure = () => {
      const widths = [...copies.children].map((c) => (c as HTMLElement).offsetWidth);
      const moreWidth = widths.pop() ?? 0;
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      setCount(fittingCount(widths, moreWidth, gap, row.clientWidth));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(row);
    return () => watch.disconnect();
  }, [line, ruler, key, showing]);
  return Math.min(count, total);
}

const MENU_ITEM = "[role='menuitem']:not(:disabled)";

/**
 * More: the tools that do not fit, in a list that drops down under it.
 * It closes when one is chosen, on Escape, or on a tap outside; arrow keys
 * move between them (like the page menu).
 */
function MoreTools({ tools }: { tools: Tool[] }) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>(MENU_ITEM)?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = [...(list.current?.querySelectorAll<HTMLElement>(MENU_ITEM) ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    items[(at + step + items.length) % items.length]?.focus();
  };

  return (
    <div className="tx-more" ref={wrapper}>
      <button
        ref={button}
        className="tx-tool"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <MoreIcon />
        <span>More</span>
      </button>
      {open && (
        <div
          ref={list}
          id={id}
          className="tx-more-list"
          role="menu"
          aria-label="More actions"
          onKeyDown={onKeyDown}
        >
          {tools.map((tool) => (
            <button
              key={tool.key}
              className="tx-more-item"
              type="button"
              role="menuitem"
              disabled={tool.disabled}
              onClick={() => {
                close();
                tool.run();
              }}
            >
              {tool.icon}
              <span>{tool.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The tags of the ticked rows: each one ticked when every row has it (–
 * when some do). Tapping one adds it to every row, or takes it off when
 * all have it. A new tag can be added and put on them at once.
 */
function SelectionTags({ view }: { view: View }) {
  const toggle = useAsyncAction(view.tagSelected);
  const create = useAsyncAction(view.tagSelectedWithNew);
  const [name, setName] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if ((await create.run(name)).ok) setName("");
  };
  return (
    <div className="selection-tags" id="selection-tags">
      {view.selectionTags.length > 0 && (
        <ul aria-label="Tags of the selected transactions">
          {view.selectionTags.map(({ tag, state }) => (
            <li key={tag.id}>
              <button
                type="button"
                className={`selection-tag ${state}`}
                aria-pressed={state === "all" ? true : state === "some" ? "mixed" : false}
                aria-label={`${tag.name}: ${state === "all" ? "on every selected" : state === "some" ? "on some selected" : "on none"}`}
                disabled={toggle.pending}
                onClick={() => void toggle.run(tag.id, state !== "all")}
              >
                <span className="selection-tag-mark" aria-hidden="true">
                  {state === "all" ? "✓" : state === "some" ? "–" : "+"}
                </span>
                <TagChip tag={tag} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="selection-tag-new" onSubmit={submit} aria-label="Add a new tag to selected">
        <label className="visually-hidden" htmlFor="selection-tag-name">
          New tag
        </label>
        <input
          id="selection-tag-name"
          value={name}
          placeholder="New tag"
          onChange={(e) => {
            setName(e.target.value);
            create.clearError();
          }}
        />
        <button className="selection-action" type="submit" disabled={create.pending}>
          Add
        </button>
      </form>
      <ErrorMessage error={toggle.error} />
      <ErrorMessage error={create.error} />
    </div>
  );
}

/**
 * Transactions still to review (from any month; in the open account only),
 * with Mark as Income, Apply income rules and Mark all as Income. Null when
 * there is nothing to review.
 */
export function ReviewCard({ view, onEdit }: { view: View; onEdit: (tx: Transaction) => void }) {
  const mark = useAsyncAction(view.markIncome);
  const incomeable = view.toReview.filter((r) => r.canBeIncome);
  if (view.toReview.length === 0) return null;

  return (
    <section className="list-card activity-review" aria-labelledby="review-title">
      <div className="section-heading">
        <h2 id="review-title">To review</h2>
        <span className="section-count">{view.toReview.length}</span>
      </div>
      <p className="empty-state">
        <Money cents={view.toReviewIn} /> in and <Money cents={view.toReviewOut} /> out are not in
        Available to Assign yet. Tap one to give it an envelope or make it a Transfer; mark
        paychecks as Income. <a href="#manage/income-rules">Income rules</a> can mark paychecks for
        you.
      </p>
      <ul className="item-list" aria-label="To review">
        {view.toReview.map(({ tx, accountName, canBeIncome }) => (
          <li className="review-item" key={tx.id}>
            <button className="review-row item-button" type="button" onClick={() => onEdit(tx)}>
              <span className="item-title">{tx.payee || "(no payee)"}</span>
              <strong>
                <Money cents={tx.amount} />
              </strong>
              <span className="item-detail">
                {tx.date} · {accountName}
              </span>
            </button>
            {canBeIncome && (
              <button
                className="text-button"
                type="button"
                disabled={mark.pending}
                onClick={() => void mark.run([tx.id])}
              >
                Mark as Income
              </button>
            )}
          </li>
        ))}
      </ul>
      {view.ruleMatches.length > 0 && (
        <button
          className="secondary-button"
          type="button"
          disabled={mark.pending}
          onClick={() => void mark.run(view.ruleMatches)}
        >
          Apply income rules ({view.ruleMatches.length}{" "}
          {view.ruleMatches.length === 1 ? "match" : "matches"})
        </button>
      )}
      {incomeable.length > 1 && (
        <button
          className="secondary-button"
          type="button"
          disabled={mark.pending}
          onClick={() => {
            if (
              window.confirm(
                `Mark all ${incomeable.length} inflows as Income? They will count toward Available to Assign.`,
              )
            ) {
              void mark.run(incomeable.map(({ tx }) => tx.id));
            }
          }}
        >
          Mark all {incomeable.length} inflows as Income
        </button>
      )}
      <ErrorMessage error={mark.error} />
    </section>
  );
}
