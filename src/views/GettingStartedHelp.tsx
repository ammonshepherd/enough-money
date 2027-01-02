import type { ReactNode } from "react";
import { SETUP_TEXT } from "../models/setup";

/** A help picture: a phone screenshot from `public/help/` (`npm run help:screenshots`). */
function Shot({ name, alt }: { name: string; alt: string }) {
  return (
    <img
      className="help-shot"
      src={`${import.meta.env.BASE_URL}help/${name}.webp`}
      alt={alt}
      width="300"
      loading="lazy"
    />
  );
}

function Step({ title, children }: { title: string; children: ReactNode }) {
  return (
    <li>
      <h3>{title}</h3>
      {children}
    </li>
  );
}

/** The full guide, on the landing site (`landing/getting-started.html`). */
const GUIDE_URL = "https://enoughmoney.app/getting-started.html";

/**
 * Manage → Getting Started (v0.70.0, `docs/proposals/onboarding.md`): how
 * a new budget is set up, in order, plan first and real money after, each
 * step with a screenshot. The setup overlay walks a new budget through the
 * same steps. Everything after setup is only in the full guide, linked at the
 * top and the bottom (v0.76.0), so there is one place to keep up to date.
 */
export function GettingStartedHelp() {
  return (
    <section className="list-card help-page" aria-labelledby="help-title">
      <h2 id="help-title">Getting started</h2>
      <p>
        EnoughMoney is for making a plan before you deal with real money: what you expect to earn
        this month, and where it should go. Then the money in your accounts is put into envelopes,
        and spending comes out of them.
      </p>
      <p>
        These are the steps to set up. <a href={GUIDE_URL}>The full guide</a> covers the rest of the
        app, and needs an internet connection.
      </p>
      <ol className="help-steps">
        <Step title="Accept your invite">
          <p>
            Open the link in the invite email, tap Accept invite and choose a password of at least
            12 characters. From then on you sign in with your email and that password.
          </p>
        </Step>
        <Step title="Name your budget">
          <p>Everyone you share your budget with sees this name.</p>
          <Shot name="name-your-budget" alt="The Name your budget screen" />
        </Step>
        <Step title={SETUP_TEXT.income.title}>
          <p>
            A new budget opens a short setup, one step at a time, with Back and Next at the bottom.
            First: how much you expect to earn this month.
          </p>
          <Shot name="setup-income" alt="Setup step 1, Expected income" />
        </Step>
        <Step title={SETUP_TEXT.envelopes.title}>
          <p>{SETUP_TEXT.envelopes.what}</p>
          <p>
            Every budget starts with two groups: Monthly (Rent/Mortgage, Utilities, Phone) and
            Frequent (Groceries, Gas, General). Start broad: you can split Groceries into Groceries
            and Eating out later.
          </p>
          <Shot name="setup-envelopes" alt="Setup step 2, the envelopes in their groups" />
        </Step>
        <Step title={SETUP_TEXT.plan.title}>
          <p>{SETUP_TEXT.plan.what}</p>
          <Shot name="setup-plan" alt="Setup step 3, Planned for each envelope" />
        </Step>
        <Step title={SETUP_TEXT.accounts.title}>
          <p>{SETUP_TEXT.accounts.what}</p>
          <p>
            Use today’s date and today’s balance; no history is needed. Each credit card gets its
            own envelope, and what the card owes is paid down by assigning money to it.
          </p>
          <Shot name="setup-accounts" alt="Setup step 4, the accounts added" />
        </Step>
        <Step title="Put your money in envelopes">
          <p>
            Finish takes you to the Budget page. Tap the green Available to Assign banner, pick an
            envelope and an amount, and keep going until Available to Assign is $0.00. Planned is
            what you hope for this month; Assigned is real money from your accounts.
          </p>
          <Shot name="assign" alt="The Budget page with the note to assign" />
        </Step>
        <Step title="Install the app">
          <p>
            Then EnoughMoney offers to install itself. Tap Install, or on an iPhone, Show me how.
            Installed, it opens from your home screen like any other app. Manage → Install on Phone
            shows the steps any time.
          </p>
          <Shot name="install" alt="The Install EnoughMoney box" />
        </Step>
      </ol>
      <p>
        From then on, add what you spend with the round + button, and each envelope shows what is
        left. <a href={GUIDE_URL}>The full guide</a> explains everyday use, importing from your
        bank, credit cards, new months and sharing.
      </p>
    </section>
  );
}
