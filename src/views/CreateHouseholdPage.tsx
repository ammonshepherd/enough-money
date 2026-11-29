import type { Budget } from "../controllers/useBudget";
import { SingleFieldForm } from "./components";
import { IncomingInvites } from "./HouseholdPeople";

/**
 * Shown while the signed-in user has no household: invites to them (Join
 * or Decline, v0.60.0), then a form to start a household of their own.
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
        <h1 id="household-title">Your household</h1>
        <p>Name the household this budget belongs to.</p>
      </header>
      <IncomingInvites budget={budget} hasHousehold={false} />
      <section className="list-card" aria-label="Start your own household">
        <SingleFieldForm
          label="Household name"
          button="Create"
          inputMode="text"
          placeholder="The Smiths"
          onSubmit={onCreate}
        />
      </section>
    </section>
  );
}
