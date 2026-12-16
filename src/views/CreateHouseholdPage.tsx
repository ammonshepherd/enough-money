import type { Budget } from "../controllers/useBudget";
import { SingleFieldForm } from "./components";
import { IncomingInvites } from "./HouseholdPeople";

/**
 * Shown while the signed-in user has no household: invites to them (Join
 * or Decline, v0.60.0), then a form to start a household of their own.
 * Since v0.70.0 it speaks of naming a budget (the household's name, which
 * Manage → Household still calls the household name).
 */
export function CreateHouseholdPage({
  budget,
  onCreate,
}: {
  budget: Budget;
  onCreate: (name: string) => Promise<void>;
}) {
  return (
    <section className="page-view stack" aria-labelledby="household-title">
      <header className="page-heading">
        <p className="eyebrow">One more step</p>
        <h1 id="household-title">Name your budget</h1>
        <p>Everyone you share your budget with will see this name.</p>
      </header>
      <IncomingInvites budget={budget} data={null} />
      <section className="list-card" aria-label="Start your own budget">
        <SingleFieldForm
          label="Budget name"
          button="Create"
          inputMode="text"
          placeholder="Smith Family Budget"
          onSubmit={onCreate}
        />
      </section>
    </section>
  );
}
