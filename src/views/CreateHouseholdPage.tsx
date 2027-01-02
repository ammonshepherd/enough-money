import { useState } from "react";
import type { Budget } from "../controllers/useBudget";
import { useBudgets } from "../controllers/useBudgets";
import { SingleFieldForm } from "./components";
import { IncomingInvites } from "./HouseholdPeople";
import { NewBudget } from "./NewBudget";

/**
 * Shown while the signed-in user has no budget: invites to them (Join or
 * Decline, v0.60.0), then a form to start one of their own from scratch, or
 * (v0.77.0) from a backup file.
 */
export function CreateHouseholdPage({ budget }: { budget: Budget }) {
  const { create } = useBudgets(budget, null);
  const [restoring, setRestoring] = useState(false);
  return (
    <section className="page-view stack" aria-labelledby="household-title">
      <header className="page-heading">
        <p className="eyebrow">One more step</p>
        <h1 id="household-title">Name your budget</h1>
        <p>Everyone you share your budget with will see this name.</p>
      </header>
      <IncomingInvites budget={budget} />
      {restoring ? (
        <NewBudget
          budget={budget}
          data={null}
          budgets={[]}
          userId={null}
          onCancel={() => setRestoring(false)}
        />
      ) : (
        <section className="list-card" aria-label="Start your own budget">
          <SingleFieldForm
            label="Budget name"
            button="Create"
            inputMode="text"
            placeholder="Smith Family Budget"
            onSubmit={(name) => create({ name })}
          />
          <button className="text-button" type="button" onClick={() => setRestoring(true)}>
            Restore from a backup file instead
          </button>
        </section>
      )}
    </section>
  );
}
