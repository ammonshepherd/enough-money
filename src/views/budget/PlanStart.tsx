import type { BudgetPageState as Page } from "../../controllers/useBudgetPage";
import { monthName } from "../../models/month";

/**
 * Shown while the month has no plan (every Planned was $0.00 when it
 * opened): plan it in three steps (PlanMonthOverlay), or upload a plan CSV.
 * It can be ignored; Planned can also be typed in each envelope's row.
 */
export function PlanStart({
  page,
  onPlan,
  onUpload,
}: {
  page: Page;
  onPlan: () => void;
  onUpload: () => void;
}) {
  return (
    <section className="plan-start" aria-labelledby="plan-start-title">
      <h2 id="plan-start-title">No plan for {page.monthLabel} yet</h2>
      <div className="plan-start-actions">
        <button className="primary-button" type="button" onClick={onPlan}>
          Plan {monthName(page.month)}
        </button>
        <button className="secondary-button" type="button" onClick={onUpload}>
          Upload a plan CSV
        </button>
      </div>
    </section>
  );
}
