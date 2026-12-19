import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { useAccountsPage } from "../controllers/useAccountsPage";
import { ROWS_PER_PAGE, useAccountView } from "../controllers/useAccountView";
import type { Budget } from "../controllers/useBudget";
import { useAccountPaneCollapsed, useSidebar } from "../controllers/useLayout";
import { formFromTransaction } from "../controllers/useTransactionEntry";
import { asDebt, formatCents, formatSignedCents } from "../models/money";
import type { Month } from "../models/month";
import type { AccountFigures, ActivityBalance, ActivityTotals } from "../models/activity";
import { accountsHref } from "../models/routes";
import { statementLine, statementStatus } from "../models/statements";
import type { BudgetData, Transaction } from "../models/types";
import { EditAccount } from "./AccountForm";
import { CardDebt } from "./CardDebt";
import { Sheet } from "./components";
import { ArrowLeftIcon, BankIcon, ImportIcon, PencilIcon } from "./icons";
import { MenuGroup, MenuItem, PageMenu } from "./PageMenu";
import { SidePanel } from "./SidePanel";
import { StatementReconcile } from "./StatementReconcile";
import { PanelAddTransaction, TransactionDialog, TransactionEntry } from "./TransactionEntry";
import { TransactionImport } from "./TransactionImport";
import { TransactionList } from "./transactions/TransactionList";
import { TransactionSearch } from "./transactions/TransactionSearch";
import { batchHeading } from "../models/batchEdits";
import { BatchDialog } from "./transactions/BatchDialog";
import { MergeDialog } from "./transactions/MergeDialog";
import { ReviewCard, SelectionBar, type BarJob } from "./transactions/TransactionTools";

type Page = ReturnType<typeof useAccountsPage>;

/** What the desktop panel (or a sheet on a phone) holds besides a transaction being edited. */
type Tool = "review" | "edit" | "import" | "reconcile";

/**
 * Accounts with something open: All accounts (every budget account) or one
 * account, each listing every transaction under month dividers. An info
 * pane pinned to the top (under an "← Accounts" link back to the list)
 * holds the name, today's balances, a box of the month picker with the
 * month's figures under it, the latest bank statement's line, and for an
 * open account the pencil (edit) and, on a phone, Reconcile
 * (StatementReconcile) and Import CSV; To review and the transaction list follow. A search field and sort
 * menu sit pinned between the pane and the ticked-rows bar; while a search
 * is on, To review steps aside so only the matches show.
 * On a desktop, editing (a transaction or the account), importing, adding
 * a transaction (the panel's Add transaction, starting in the open account;
 * Import CSV and Reconcile are under it)
 * and To review sit in the panel on the right.
 * On a phone the page menu folds every day to its heading (each day heading
 * also folds its own day), collapses the info pane to the balance, and for
 * an open account sorts the list.
 */
export function AccountView({
  budget,
  data,
  page,
  month,
  accountId,
  userId,
  desktop,
}: {
  budget: Budget;
  data: BudgetData;
  page: Page;
  month: Month;
  /** The open account; null for All accounts. */
  accountId: string | null;
  userId: string;
  desktop: boolean;
}) {
  const view = useAccountView(budget, data, month, accountId);
  const account = view.account;
  // The headline balance: what is available on checking (today), what is
  // owed on a card at the end of the month (negative: debt), what it is on a
  // tracking account (today). The reconciled figure takes the bank's name,
  // Current Balance, except on a tracking account.
  const isCard = account?.type === "credit_card";
  const isChecking = account?.type === "checking" && account.onBudget;
  const balanceLabel = isChecking ? "Available Balance" : isCard ? "Total Owed" : "Current Balance";
  const headline = (figures: AccountFigures) => (isCard ? figures.monthEnd : figures.current);
  const reconciledLabel = isChecking || isCard ? "Current Balance" : "Reconciled";
  /** The open account's row, with what the edit form needs; null when closed (read only). */
  const editable = page.openAccounts.find((a) => a.id === accountId) ?? null;
  const panel = useSidebar("panel", userId);
  const pencil = useRef<HTMLButtonElement>(null);
  const listHref = accountsHref(null, month);

  /** The transaction open in the edit dialog (in the panel on a desktop). */
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [tool, setTool] = useState<Tool>("review");
  /** Desktop: the panel holds the new transaction form. */
  const [adding, setAdding] = useState(false);
  /** Desktop (v0.68.1): the panel holds a dialog of the selection bar. */
  const [job, setJob] = useState<BarJob | null>(null);
  const openJob = (next: BarJob) => {
    setEditing(null);
    setAdding(false);
    setTool("review");
    setJob(next);
    panel.expand();
  };
  const edit = (tx: Transaction) => {
    setEditing(tx);
    setJob(null);
    setAdding(false);
    if (desktop) panel.expand();
  };
  const openTool = (next: Tool) => {
    setEditing(null);
    setJob(null);
    setAdding(false);
    setTool(next);
    if (desktop) panel.expand();
  };
  const startAdding = () => {
    setEditing(null);
    setJob(null);
    setAdding(true);
    panel.expand();
  };
  /** Back to To review; focus returns to the pencil (a <dialog> does that by itself). */
  const closeTool = () => {
    const wasEdit = tool === "edit";
    setTool("review");
    if (desktop && wasEdit) pencil.current?.focus();
  };

  // Folded days: all of them after "Collapse all dates", except those tapped
  // open (or, with none folded, just those tapped shut). Not remembered.
  const [folds, setFolds] = useState({
    all: false,
    flipped: new Set<string>() as ReadonlySet<string>,
  });
  const isFolded = (date: string) => folds.all !== folds.flipped.has(date);
  const toggleDay = (date: string) =>
    setFolds((f) => {
      const flipped = new Set(f.flipped);
      if (!flipped.delete(date)) flipped.add(date);
      return { ...f, flipped };
    });
  const paneFold = useAccountPaneCollapsed(userId);
  const paneCollapsed = paneFold.collapsed && !desktop;

  /** Splits the user closed (they start open). */
  const [closedSplits, setClosedSplits] = useState<ReadonlySet<string>>(new Set());
  const toggleSplit = (id: string) =>
    setClosedSplits((closed) => {
      const next = new Set(closed);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const missing = accountId !== null && !account;
  // Today's balances stay pinned at the top (v0.62.1); the search and the
  // ticked-rows bar pin just under them, so their height is passed on.
  const today = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const strip = today.current;
    const host = strip?.parentElement?.parentElement;
    if (!strip || !host) return;
    const pass = () => host.style.setProperty("--pinned-today", `${strip.offsetHeight}px`);
    pass();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(pass);
    watch.observe(strip);
    return () => {
      watch.disconnect();
      host.style.removeProperty("--pinned-today");
    };
  }, [desktop, accountId, missing]);

  if (missing) {
    return (
      <p className="notice activity-notice">
        That account is not in this household. <a href={listHref}>Back to accounts</a>
      </p>
    );
  }

  const title = account?.name ?? "All accounts";
  const monthNav = (
    <PaneMonth label={view.monthLabel} previousHref={view.previousHref} nextHref={view.nextHref} />
  );

  // The way back sits above the info pane, a solid pill (.back-link), and
  // scrolls away while the pane stays pinned.
  const back = (
    <a className="back-link account-back" href={listHref} aria-label="Back to accounts">
      <ArrowLeftIcon />
      Accounts
    </a>
  );

  // A collapsed card keeps only its name line (v0.66.1), with what it owes
  // today (every transaction, as its row on the list) beside the name.
  const collapsedOwed = paneCollapsed && isCard && view.figures ? view.figures.current : null;
  const todayFigures =
    paneCollapsed && isCard ? null : paneCollapsed ? (
      <dl className="account-figures folded" aria-label={`${title} balance`}>
        {view.figures ? (
          <Figure label={balanceLabel} cents={headline(view.figures)} />
        ) : (
          <Figure label="Balance Today" cents={view.balance.today} />
        )}
      </dl>
    ) : view.figures ? (
      <dl className="account-figures today" aria-label={`${title} balances today`}>
        <Figure label="Opening Balance" cents={view.figures.opening} />
        <Figure label={reconciledLabel} cents={view.figures.reconciled} />
        {!isCard && <Figure label={balanceLabel} cents={view.figures.current} />}
      </dl>
    ) : (
      <AllAccountsToday balance={view.balance} />
    );

  const paneRest = paneCollapsed ? null : view.figures ? (
    <>
      <div className="pane-month-box">
        {monthNav}
        <dl className="account-figures" aria-label={`${title} figures for ${view.monthLabel}`}>
          <Figure label="Month Start" cents={view.figures.monthStart} />
          <Figure label="Money In" cents={view.figures.moneyIn} signed tone="in" />
          <Figure label="Money Out" cents={-view.figures.moneyOut} signed tone="out" />
          {isCard && <Figure label={balanceLabel} cents={view.figures.monthEnd} />}
          {view.figures.extraPaid !== null && (
            <Figure label="Extra Paid" cents={view.figures.extraPaid} />
          )}
        </dl>
      </div>
    </>
  ) : (
    <AllAccountsMonth totals={view.totals} monthLabel={view.monthLabel} monthNav={monthNav} />
  );
  // A desktop has them in the panel, under Add transaction.
  const showActions = editable !== null && !paneCollapsed && !desktop;
  // The latest bank statement (statements.ts): matched, or broken by a later edit.
  const statement = account && !paneCollapsed ? statementStatus(data, account.id) : null;

  // One box in three parts: the name scrolls away, today's balances (the
  // opening balance with them) stay pinned, and the month scrolls away.
  const pane = (
    <section className="account-pane-parts" aria-labelledby="account-pane-title">
      <div
        className={
          todayFigures ? "account-pane account-pane-top" : "account-pane account-pane-top alone"
        }
      >
        <div className="account-pane-head">
          {/* The amount sits beside the name, or under it when the name is long. */}
          <div className="account-pane-name">
            <h2 id="account-pane-title">
              {title}
              {account?.closedAt && <span className="account-closed-tag">Closed</span>}
            </h2>
            {collapsedOwed !== null && (
              <p className={collapsedOwed < 0 ? "account-pane-owed negative" : "account-pane-owed"}>
                <span className="visually-hidden">Owed today </span>
                {formatCents(collapsedOwed)}
              </p>
            )}
          </div>
          {editable && (
            <button
              ref={pencil}
              className="pane-icon-button"
              type="button"
              aria-label={`Edit ${editable.name}`}
              onClick={() => openTool("edit")}
            >
              <PencilIcon />
            </button>
          )}
        </div>
      </div>
      {/* Kept (hidden) when empty, so the pinned height it passes on drops to 0. */}
      <div ref={today} className="account-pane account-pane-today" hidden={!todayFigures}>
        {todayFigures}
      </div>
      {(paneRest || showActions) && (
        <div className="account-pane account-pane-rest">
          {paneRest}
          {statement && (
            <p className={statement.matches ? "statement-status" : "statement-status broken"}>
              {statementLine(statement, isCard)}
            </p>
          )}
          {showActions && (
            <div className="account-actions">
              <button className="pane-action" type="button" onClick={() => openTool("reconcile")}>
                <BankIcon />
                Reconcile
              </button>
              <button className="pane-action" type="button" onClick={() => openTool("import")}>
                <ImportIcon />
                Import CSV
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );

  const list = (
    <TransactionList
      days={view.days}
      months={view.months}
      flatRows={view.flatRows}
      highlightEnvelopeId={view.search.envelopeId}
      leftCount={view.leftCount}
      pageSize={ROWS_PER_PAGE}
      onShowMore={view.showMore}
      emptyText={
        view.search.searching
          ? "No transactions match."
          : `No transactions in ${account ? account.name : "any account"} yet.`
      }
      showAccount={!account}
      selected={view.selected}
      onToggleSelected={view.toggleSelected}
      closedSplits={closedSplits}
      onToggleSplit={toggleSplit}
      onEdit={edit}
      editingId={editing?.id ?? null}
      desktop={desktop}
      isFolded={isFolded}
      onToggleDay={toggleDay}
    />
  );
  const review = <ReviewCard view={view} onEdit={edit} />;
  // The sort menu sits beside the search on a desktop; a phone has it in the page menu.
  const search = <TransactionSearch search={view.search} showSort={desktop} />;

  // Day headings show unless the list is sorted other than by date.
  const shownDays = view.flatRows ? [] : view.days.map((day) => day.date);
  const allFolded = shownDays.length > 0 && shownDays.every(isFolded);
  const menu = (
    <PageMenu label={`${title} menu`}>
      <MenuGroup label="View">
        {shownDays.length > 0 && (
          <MenuItem onSelect={() => setFolds({ all: !allFolded, flipped: new Set() })}>
            {allFolded ? "Expand all dates" : "Collapse all dates"}
          </MenuItem>
        )}
        <MenuItem checked={paneFold.collapsed} onSelect={paneFold.toggle}>
          Collapse info pane
        </MenuItem>
      </MenuGroup>
      <MenuGroup label="Sort by">
        {view.search.sortKeys.map((key) => (
          <MenuItem
            key={key.value}
            radio
            checked={view.search.sort.key === key.value}
            onSelect={() => view.search.setSortKey(key.value)}
          >
            {key.label}
          </MenuItem>
        ))}
      </MenuGroup>
      <MenuGroup label="Order">
        <MenuItem
          radio
          checked={view.search.sort.direction === "asc"}
          onSelect={() => view.search.setSortDirection("asc")}
        >
          Ascending
        </MenuItem>
        <MenuItem
          radio
          checked={view.search.sort.direction === "desc"}
          onSelect={() => view.search.setSortDirection("desc")}
        >
          Descending
        </MenuItem>
      </MenuGroup>
    </PageMenu>
  );
  const notice = !view.hasOpenAccounts && (
    <p className="notice activity-notice">
      <a href={listHref}>Add an account</a> before entering transactions.
    </p>
  );
  const editAccount = editable && (
    <EditAccount
      key={editable.id}
      account={editable}
      page={page}
      onDone={closeTool}
      onClosed={() => {
        setTool("review");
        window.location.hash = listHref;
      }}
    />
  );
  const importCsv = editable && (
    <TransactionImport budget={budget} data={data} accountId={editable.id} />
  );
  const reconcile = editable && (
    <StatementReconcile
      key={editable.id}
      budget={budget}
      data={data}
      accountId={editable.id}
      onDone={closeTool}
    />
  );

  // A tracking account has nothing to review: the panel says what it is instead.
  const tracking = account?.onBudget === false;
  const backLabel = tracking ? "‹ Back" : "‹ Back to To review";

  /** The desktop panel: a new or edited transaction, the account form, import, or To review. */
  const openedTool = job || editing ? null : tool;
  let panelLabel = tracking ? "Tracking account" : "To review";
  let panelBody: ReactNode = tracking ? (
    <div className="month-summary">
      <h2>Tracking account</h2>
      <p className="empty-state">
        {account.name} stands alone, outside the budget: it never counts toward Available to Assign,
        and its transactions have no envelopes or transfers.
      </p>
      <p className="panel-hint">Choose a transaction to edit it here.</p>
    </div>
  ) : view.toReview.length > 0 ? (
    review
  ) : (
    <div className="month-summary">
      <h2>To review</h2>
      <p className="empty-state">
        Nothing to review{account ? ` in ${account.name}` : ""}. Every transaction has an envelope,
        is Income, or is a Transfer.
      </p>
      <p className="panel-hint">Choose a transaction to edit it here.</p>
    </div>
  );
  const batch = view.batch;
  if (job && batch) {
    panelLabel = job.kind === "merge" ? "Merge duplicates" : batchHeading(job.kind);
    panelBody = (
      <PanelBack label={backLabel} onBack={() => setJob(null)}>
        {job.kind === "merge" ? (
          <MergeDialog batch={batch} onClose={() => setJob(null)} />
        ) : (
          <BatchDialog
            key={job.kind}
            batch={batch}
            kind={job.kind}
            firstDate={job.firstDate}
            onClose={() => setJob(null)}
          />
        )}
      </PanelBack>
    );
  } else if (adding && view.hasOpenAccounts) {
    panelLabel = "Add a transaction";
    panelBody = (
      <PanelAddTransaction
        budget={budget}
        data={data}
        accountId={editable?.id ?? null}
        onClose={() => setAdding(false)}
      />
    );
  } else if (editing) {
    panelLabel = "Edit transaction";
    panelBody = (
      <PanelBack label={backLabel} onBack={() => setEditing(null)}>
        <TransactionEntry
          key={editing.id}
          budget={budget}
          data={data}
          initial={formFromTransaction(editing, data)}
          heading="Edit transaction"
          onDone={() => setEditing(null)}
          onCancel={() => setEditing(null)}
          onDelete={async () => {
            await view.deleteTransaction(editing.id);
            setEditing(null);
          }}
        />
      </PanelBack>
    );
  } else if (tool === "edit" && editAccount) {
    panelLabel = `Edit ${editable.name}`;
    panelBody = (
      <PanelBack label={backLabel} onBack={closeTool}>
        {editAccount}
      </PanelBack>
    );
  } else if (tool === "reconcile" && reconcile) {
    panelLabel = `Reconcile ${editable.name}`;
    panelBody = (
      <PanelBack label={backLabel} onBack={closeTool}>
        {reconcile}
      </PanelBack>
    );
  } else if (tool === "import" && importCsv) {
    panelLabel = `Import CSV into ${editable.name}`;
    panelBody = (
      <PanelBack label={backLabel} onBack={closeTool}>
        {importCsv}
      </PanelBack>
    );
  }

  return (
    <>
      {desktop ? (
        <>
          <CardDebt data={data} />
          {notice}
          {back}
          <div className="activity-work">
            <div className="activity-table">
              {pane}
              <div className="account-sticky">
                {search}
                <SelectionBar view={view} onOpen={openJob} />
              </div>
              {list}
            </div>
            <SidePanel
              label={panelLabel}
              collapsed={panel.collapsed}
              onToggle={panel.toggle}
              adding={adding}
              onAdd={view.hasOpenAccounts ? startAdding : undefined}
              tools={
                editable
                  ? [
                      {
                        label: "Import CSV",
                        icon: <ImportIcon />,
                        open: openedTool === "import",
                        onOpen: () => openTool("import"),
                      },
                      {
                        label: "Reconcile",
                        icon: <BankIcon />,
                        open: openedTool === "reconcile",
                        onOpen: () => openTool("reconcile"),
                      },
                    ]
                  : []
              }
            >
              {panelBody}
            </SidePanel>
          </div>
        </>
      ) : (
        <>
          {menu}
          <CardDebt data={data} />
          {back}
          {pane}
          <div className="account-sticky">
            {search}
            <SelectionBar view={view} />
          </div>
          {notice}
          {!view.search.searching && review}
          {list}
          <TransactionDialog
            budget={budget}
            data={data}
            open={editing !== null}
            heading="Edit transaction"
            initial={() => formFromTransaction(editing!, data)}
            onClose={() => setEditing(null)}
            onDelete={async () => {
              if (editing) await view.deleteTransaction(editing.id);
            }}
          />
          <Sheet
            open={tool === "edit" && editable !== null}
            label={`Edit ${editable?.name ?? "account"}`}
            onClose={closeTool}
          >
            {() => editAccount}
          </Sheet>
          <Sheet
            open={tool === "reconcile" && editable !== null}
            label={`Reconcile ${editable?.name ?? "account"}`}
            onClose={closeTool}
          >
            {() => reconcile}
          </Sheet>
          <Sheet
            open={tool === "import" && editable !== null}
            label={`Import CSV into ${editable?.name ?? "account"}`}
            onClose={closeTool}
          >
            {() => (
              <>
                {importCsv}
                <button className="secondary-button sheet-close" type="button" onClick={closeTool}>
                  Close
                </button>
              </>
            )}
          </Sheet>
        </>
      )}
    </>
  );
}

/** One labeled figure in the info pane's grid. */
function Figure({
  label,
  cents,
  signed = false,
  tone,
}: {
  label: string;
  cents: number;
  signed?: boolean;
  tone?: "in" | "out";
}) {
  return (
    <div className={tone ? `account-figure ${tone}` : "account-figure"}>
      <dt>{label}</dt>
      <dd>{signed ? formatSignedCents(cents) : formatCents(cents)}</dd>
    </div>
  );
}

/**
 * Every budget account together: today's balance (cash and card debt, or
 * the reconciled balance, under it), then the month picker and the month's
 * money in and out (transfers left out). On the accounts list and on All
 * accounts.
 */
export function AllAccountsTotals({
  balance,
  totals,
  monthLabel,
  monthNav,
}: {
  balance: ActivityBalance;
  totals: ActivityTotals;
  monthLabel: string;
  monthNav: ReactNode;
}) {
  return (
    <>
      <AllAccountsToday balance={balance} />
      <AllAccountsMonth totals={totals} monthLabel={monthLabel} monthNav={monthNav} />
    </>
  );
}

/** Every budget account together, today. */
function AllAccountsToday({ balance }: { balance: ActivityBalance }) {
  return (
    <dl className="account-figures" aria-label="All accounts balance today">
      <div className="account-figure">
        <dt>Balance Today</dt>
        <dd>{formatCents(balance.today)}</dd>
      </div>
      <div className="account-figure">
        {balance.hasCards ? (
          <>
            <dt>Cash</dt>
            <dd>{formatCents(balance.cash)}</dd>
          </>
        ) : (
          <>
            <dt>Reconciled</dt>
            <dd>{formatCents(balance.reconciled)}</dd>
          </>
        )}
      </div>
      {balance.hasCards && (
        <div className="account-figure">
          <dt>Card Debt</dt>
          <dd>{formatCents(asDebt(balance.cardsOwe))}</dd>
        </div>
      )}
    </dl>
  );
}

/** The month picker and every budget account's Money In and Money Out that month. */
function AllAccountsMonth({
  totals,
  monthLabel,
  monthNav,
}: {
  totals: ActivityTotals;
  monthLabel: string;
  monthNav: ReactNode;
}) {
  return (
    <div className="pane-month-box">
      {monthNav}
      <dl className="account-figures" aria-label={`All accounts totals for ${monthLabel}`}>
        <div className="account-figure in">
          <dt>Money In</dt>
          <dd>{formatSignedCents(totals.moneyIn)}</dd>
        </div>
        <div className="account-figure out">
          <dt>Money Out</dt>
          <dd>{formatSignedCents(-totals.moneyOut)}</dd>
        </div>
      </dl>
    </div>
  );
}

/**
 * The month picker inside an info pane (decided in v0.62.0, in place of the
 * purple month band): it changes only the figures under it, never the list.
 */
export function PaneMonth({
  label,
  previousHref,
  nextHref,
}: {
  label: string;
  previousHref: string;
  nextHref: string;
}) {
  return (
    <nav className="pane-month" aria-label="Month">
      <a href={previousHref} aria-label="Previous month">
        ‹
      </a>
      <span aria-live="polite">{label}</span>
      <a href={nextHref} aria-label="Next month">
        ›
      </a>
    </nav>
  );
}

function PanelBack({
  label,
  onBack,
  children,
}: {
  label: string;
  onBack: () => void;
  children: ReactNode;
}) {
  return (
    <div className="panel-edit">
      <button className="text-button panel-back" type="button" onClick={onBack}>
        {label}
      </button>
      {children}
    </div>
  );
}
