import { useState } from "react";
import type { Budget } from "../../controllers/useBudget";
import { useBudgetPage } from "../../controllers/useBudgetPage";
import type { PlanMonthOpen } from "../../controllers/usePlanMonth";
import { useCollapsedGroups } from "../../controllers/useCollapsedGroups";
import { useCompactRows, useSidebar } from "../../controllers/useLayout";
import { formFromTransaction, type TransactionForm } from "../../controllers/useTransactionEntry";
import { currentMonth, type Month } from "../../models/month";
import { accountsHref, budgetHref, manageHref } from "../../models/routes";
import type { BudgetData } from "../../models/types";
import { ErrorMessage, Money, Sheet } from "../components";
import { useAsyncAction } from "../../controllers/useAsyncAction";
import { AssignFromAvailable } from "../AssignFromAvailable";
import { CardDebt } from "../CardDebt";
import { EnvelopePlanImport } from "../EnvelopePlanImport";
import { EnvelopeSheet } from "../EnvelopeSheet";
import { MoveFromEnvelope } from "../MoveFromEnvelope";
import { MenuItem, PageMenu } from "../PageMenu";
import { PlanMonthOverlay } from "../PlanMonthOverlay";
import { SidePanel } from "../SidePanel";
import { PanelAddTransaction, TransactionDialog, TransactionEntry } from "../TransactionEntry";
import { GroupSection } from "../budget/GroupSection";
import { MonthSummary } from "../budget/MonthSummary";
import { ExpectedIncome, PlanStrip } from "../budget/ExpectedIncome";
import { PlanStart } from "../budget/PlanStart";

export function BudgetPage({
  budget,
  data,
  month,
  userId,
  planning,
  desktop = false,
}: {
  budget: Budget;
  data: BudgetData;
  month: Month;
  userId: string;
  /** Whether the steps for planning this month are open over the page. */
  planning: PlanMonthOpen;
  /**
   * The desktop layout: the month and Available to Assign share one band,
   * envelopes are one-line table rows, and the envelope (or a transaction
   * being edited) shows in a panel on the right instead of a sheet.
   */
  desktop?: boolean;
}) {
  const page = useBudgetPage(budget, data, month);
  const collapse = useCollapsedGroups(
    userId,
    data.household.id,
    data.groups.map((g) => g.id),
  );
  const { view } = page;
  // The envelope whose sheet is open; it closes by itself if the envelope goes.
  const [openId, setOpenId] = useState<string | null>(null);
  const detail = openId ? page.detail(openId) : null;
  const over = view.overAssigned > 0;
  const [uploading, setUploading] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [settingIncome, setSettingIncome] = useState(false);
  // The envelope whose left amount was tapped: the move dialog is open for it.
  const [movingId, setMovingId] = useState<string | null>(null);
  const moving = movingId ? (page.detail(movingId)?.row ?? null) : null;
  // A transaction tapped in the envelope sheet; the dialog closes if it goes.
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = editingId ? page.transaction(editingId) : undefined;
  const panel = useSidebar("panel", userId);
  // Desktop: the panel holds the new transaction form (its Add transaction).
  const [adding, setAdding] = useState(false);
  // Pay card: the form filled in with a payment to a card (a dialog on a
  // phone, the panel on a desktop); nothing is saved until Save.
  const [paying, setPaying] = useState<{ key: number; form: TransactionForm } | null>(null);
  const payCard = (envelopeId: string) => {
    const form = page.cardPayment(envelopeId);
    if (!form) return;
    setPaying({ key: Date.now(), form });
    if (desktop) {
      setAdding(false);
      setEditingId(null);
      panel.expand();
    }
  };
  // Phone only: rows down to name and what is left, Saved under it (desktop rows are one line).
  const rows = useCompactRows(userId);
  const compact = !desktop && rows.compact;
  const groupIds = data.groups.map((g) => g.id);
  const allCollapsed = collapse.allCollapsed(groupIds);
  const today = currentMonth();
  const openEnvelope = (id: string) => {
    setOpenId(id);
    setEditingId(null);
    setAdding(false);
    setPaying(null);
    if (desktop) panel.expand();
  };
  const closeEnvelope = () => {
    setOpenId(null);
    setEditingId(null);
  };

  const monthNav = (
    <div className="budget-month month-nav">
      <a href={page.previousHref} aria-label="Previous month">
        ‹
      </a>
      <span>{page.monthLabel}</span>
      <a href={page.nextHref} aria-label="Next month">
        ›
      </a>
    </div>
  );
  // Hidden when there is nothing left to assign (but shown when over assigned).
  // Tapping it opens a dialog to assign to an envelope (or take back, when over).
  const assignCard = view.availableToAssign !== 0 && (
    <section className={over ? "assign-card over" : "assign-card"} aria-label="Available to Assign">
      <button type="button" aria-haspopup="dialog" onClick={() => setAssigning(true)}>
        <span className="assign-label">{over ? "Over Assigned" : "Available to Assign"}</span>
        <Money cents={over ? view.overAssigned : view.availableToAssign} />
      </button>
    </section>
  );
  // The plan against the Expected income (v0.55.0).
  const planStrip = page.showPlanStrip && (
    <PlanStrip page={page} onOpen={() => setSettingIncome(true)} />
  );
  const groupSection = (group: (typeof page.groups)[number]) => (
    <GroupSection
      key={group.id}
      group={group}
      page={page}
      collapsed={collapse.isCollapsed(group.id)}
      onToggle={() => collapse.toggle(group.id)}
      onExpand={() => collapse.expand(group.id)}
      onOpen={openEnvelope}
      onMove={setMovingId}
      onPay={payCard}
      desktop={desktop}
      selectedId={desktop ? openId : null}
    />
  );
  const groups = page.groups.map(groupSection);
  // Desktop: the card payments group is its own box above the table, with
  // its own columns (v0.42.2).
  const cardGroup = page.groups.find((group) => group.cards);
  const tableGroups = page.groups.filter((group) => !group.cards);
  const unusedToggle = view.unusedCount > 0 && (
    <p className="unused-toggle">
      <button className="text-button" type="button" onClick={page.toggleUnused}>
        {page.showUnused
          ? "Hide envelopes not used this month"
          : `Show ${view.unusedCount} ${view.unusedCount === 1 ? "envelope" : "envelopes"} not used this month`}
      </button>
    </p>
  );
  /** Desktop: back from editing a transaction to its envelope. */
  const stopEditing = () => setEditingId(null);

  // Notes above the envelopes: assigning after setup, to review, no
  // accounts or envelopes, starting the plan.
  const notices = (
    <>
      {page.assignNotice && (
        <AssignNotice planned={page.monthPlanned} onDismiss={page.dismissAssignNotice} />
      )}

      {view.toReview.count > 0 && (
        <p className="notice compact">
          {view.toReview.count} {view.toReview.count === 1 ? "transaction" : "transactions"} to
          review (<Money cents={view.toReview.inflow} /> in, <Money cents={view.toReview.outflow} />{" "}
          out) {view.toReview.count === 1 ? "is" : "are"} not in Available to Assign yet.{" "}
          <a href={accountsHref("all", month)}>Review them in All accounts</a>.
        </p>
      )}

      {data.accounts.length === 0 && (
        <p className="notice compact">
          Start by <a href="#accounts">adding an account</a>; its balance becomes money to assign.
        </p>
      )}

      {view.groups.length === 0 && (
        <p className="notice compact">
          No envelopes yet. <a href="#manage/groups">Add an envelope group in Manage</a>, then add
          envelopes to it here with its + button.
        </p>
      )}

      {page.planOffered && (
        <PlanStart page={page} onPlan={planning.start} onUpload={() => setUploading(true)} />
      )}
    </>
  );

  return (
    <section
      className={compact ? "page-view budget-page compact-rows" : "page-view budget-page"}
      aria-labelledby="budget-title"
    >
      {/* Read by screen readers; the envelopes get the screen space. */}
      <h1 id="budget-title" className="visually-hidden">
        Budget
      </h1>

      {desktop ? (
        // The month, pinned to the top while the envelopes scroll.
        <div className="budget-band">{monthNav}</div>
      ) : (
        <>
          {monthNav}
          <PageMenu label="Budget menu">
            <MenuItem checked={rows.compact} onSelect={rows.toggle}>
              Compact rows
            </MenuItem>
            {groupIds.length > 0 && (
              <MenuItem onSelect={() => collapse.setAll(groupIds, !allCollapsed)}>
                {allCollapsed ? "Expand all groups" : "Collapse all groups"}
              </MenuItem>
            )}
            {month !== today && (
              <MenuItem onSelect={() => (window.location.hash = budgetHref(today))}>
                Go to this month
              </MenuItem>
            )}
            <MenuItem onSelect={() => (window.location.hash = manageHref("groups"))}>
              Edit groups
            </MenuItem>
          </PageMenu>
          <CardDebt data={data} />
          {/* Stays at the top while the envelopes scroll under it. */}
          {(assignCard || planStrip) && (
            <div className="assign-wrap">
              {assignCard}
              {planStrip}
            </div>
          )}
        </>
      )}
      {desktop && <CardDebt data={data} />}

      {!desktop && notices}

      {desktop ? (
        <div className="budget-work">
          {/* The envelopes' column: Available to Assign (pinned under the
              band while the envelopes scroll), the notes, then the tables. */}
          <div className="budget-main">
            {assignCard && <div className="assign-wrap">{assignCard}</div>}
            {notices}
            <div className="budget-tables">
              {cardGroup && (
                <div className="envelope-table card-table">
                  <div className="envelope-colhead" aria-hidden="true">
                    <span>Card</span>
                    <span>Available to pay</span>
                    <span>Remaining debt</span>
                    <span />
                  </div>
                  {groupSection(cardGroup)}
                </div>
              )}
              {(tableGroups.length > 0 || unusedToggle) && (
                <div className="envelope-table">
                  {tableGroups.length > 0 && (
                    <div className="envelope-colhead" aria-hidden="true">
                      <span>Envelope</span>
                      <span>Saved</span>
                      <span>Planned</span>
                      <span>Assigned</span>
                      <span>Spent</span>
                      <span>Remaining</span>
                    </div>
                  )}
                  {tableGroups.map(groupSection)}
                  {unusedToggle}
                </div>
              )}
            </div>
          </div>
          {/* The plan strip heads the panel's column. */}
          <div className="budget-side">
            {planStrip}
            <SidePanel
              label={
                paying
                  ? "Pay card"
                  : adding
                    ? "Add a transaction"
                    : detail
                      ? `${detail.row.name} envelope`
                      : `${page.monthLabel} summary`
              }
              collapsed={panel.collapsed}
              onToggle={panel.toggle}
              adding={adding}
              onAdd={() => {
                setPaying(null);
                setAdding(true);
                panel.expand();
              }}
            >
              {paying ? (
                <PanelAddTransaction
                  key={paying.key}
                  budget={budget}
                  data={data}
                  accountId={null}
                  initial={paying.form}
                  heading="Pay card"
                  onClose={() => setPaying(null)}
                />
              ) : adding ? (
                <PanelAddTransaction
                  budget={budget}
                  data={data}
                  accountId={null}
                  onClose={() => setAdding(false)}
                />
              ) : editing ? (
                <div className="panel-edit">
                  <button className="text-button panel-back" type="button" onClick={stopEditing}>
                    ‹ Back to {detail ? detail.row.name : "the summary"}
                  </button>
                  <TransactionEntry
                    key={editing.id}
                    budget={budget}
                    data={data}
                    initial={formFromTransaction(editing, data)}
                    heading="Edit transaction"
                    onDone={stopEditing}
                    onCancel={stopEditing}
                    canDelete
                  />
                </div>
              ) : detail ? (
                <EnvelopeSheet
                  key={detail.row.id}
                  detail={detail}
                  page={page}
                  docked
                  onClose={closeEnvelope}
                  onEditTransaction={setEditingId}
                  onPay={() => payCard(detail.row.id)}
                />
              ) : (
                <MonthSummary page={page} onOpen={openEnvelope} />
              )}
            </SidePanel>
          </div>
        </div>
      ) : (
        <>
          {groups}
          {unusedToggle}
        </>
      )}

      <Sheet
        open={!desktop && detail !== null}
        label={`${detail?.row.name ?? "Envelope"} envelope`}
        className="sheet bottom"
        onClose={closeEnvelope}
      >
        {() => (
          <EnvelopeSheet
            detail={detail!}
            page={page}
            onClose={() => setOpenId(null)}
            onEditTransaction={setEditingId}
            onPay={() => payCard(detail!.row.id)}
          />
        )}
      </Sheet>

      {/* Opens over the envelope sheet, which stays open underneath. */}
      <TransactionDialog
        budget={budget}
        data={data}
        open={!desktop && editing !== undefined}
        heading="Edit transaction"
        initial={() => formFromTransaction(editing!, data)}
        onClose={() => setEditingId(null)}
        canDelete
      />

      {/* Pay card: opens over the envelope sheet when tapped there. */}
      <TransactionDialog
        budget={budget}
        data={data}
        open={!desktop && paying !== null}
        heading="Pay card"
        initial={() => paying!.form}
        onClose={() => setPaying(null)}
      />

      <Sheet
        open={assigning}
        label="Assign money"
        className="sheet assign-sheet"
        onClose={() => setAssigning(false)}
      >
        {() => <AssignFromAvailable page={page} onDone={() => setAssigning(false)} />}
      </Sheet>

      <Sheet
        open={settingIncome}
        label={`Expected income for ${page.monthLabel}`}
        className="sheet assign-sheet"
        onClose={() => setSettingIncome(false)}
      >
        {() => (
          <div className="assign-form">
            <div className="section-heading">
              <h2>Expected income</h2>
            </div>
            <ExpectedIncome page={page} onDone={() => setSettingIncome(false)} />
            <div className="assign-form-actions">
              <button className="text-button" type="button" onClick={() => setSettingIncome(false)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </Sheet>

      <Sheet
        open={moving !== null}
        label="Move money"
        className="sheet assign-sheet"
        onClose={() => setMovingId(null)}
      >
        {() => <MoveFromEnvelope page={page} from={moving!} onDone={() => setMovingId(null)} />}
      </Sheet>

      {planning.open && (
        <PlanMonthOverlay
          budget={budget}
          data={data}
          month={month}
          userId={userId}
          due={page.due}
          onClose={planning.close}
          onSaved={() => {
            planning.close();
            page.planStarted();
          }}
          onUpload={() => {
            planning.close();
            setUploading(true);
          }}
        />
      )}

      <Sheet
        open={uploading}
        label={`Upload a plan for ${page.monthLabel}`}
        className="sheet bottom"
        onClose={() => setUploading(false)}
      >
        {() => (
          <div className="envelope-sheet">
            <div className="sheet-handle" aria-hidden="true" />
            <header className="sheet-header">
              <span className="sheet-eyebrow">Plan for {page.monthLabel}</span>
              <button
                className="sheet-close"
                type="button"
                aria-label="Close"
                onClick={() => setUploading(false)}
              >
                ×
              </button>
            </header>
            <EnvelopePlanImport
              budget={budget}
              data={data}
              month={month}
              onDone={() => {
                setUploading(false);
                page.planStarted();
              }}
            />
          </div>
        )}
      </Sheet>
    </section>
  );
}

/**
 * After setup (v0.70.0): put the money you have into envelopes. It goes
 * once Available to Assign is $0.00, or when dismissed.
 */
function AssignNotice({
  planned,
  onDismiss,
}: {
  /** The month has a plan, as after setup; a copied budget (v0.77.0) has none yet. */
  planned: boolean;
  onDismiss: () => Promise<void>;
}) {
  const dismiss = useAsyncAction(onDismiss);
  return (
    <section className="notice assign-notice" aria-labelledby="assign-notice-title">
      <div>
        <h2 id="assign-notice-title">Now put your money in envelopes</h2>
        <p>
          {planned && "Your plan is ready. "}Tap Available to Assign at the top and fill in each
          envelope’s Assigned, starting with what it needs first, until Available to Assign is
          $0.00.
        </p>
        <ErrorMessage error={dismiss.error} />
      </div>
      <button
        className="icon-button"
        type="button"
        aria-label="Dismiss"
        disabled={dismiss.pending}
        onClick={() => void dismiss.run()}
      >
        ×
      </button>
    </section>
  );
}
