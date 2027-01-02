import { useState, type JSX } from "react";
import { useAsyncAction } from "../../controllers/useAsyncAction";
import type { Budget } from "../../controllers/useBudget";
import type { DeleteAccount } from "../../controllers/useDeleteAccount";
import { APP_VERSION } from "../../models/appInfo";
import type { InstallHelp } from "../../models/installHelp";
import { manageHref, type ManageSection } from "../../models/routes";
import { greeting } from "../../models/signInDetails";
import type { BudgetSummary } from "../../models/household";
import type { BudgetData } from "../../models/types";
import { About } from "../About";
import { GettingStartedHelp } from "../GettingStartedHelp";
import { AppearanceSettings } from "../AppearanceSettings";
import { BackupExport } from "../Backup";
import { BudgetsPage } from "../Budgets";
import { CardDebt } from "../CardDebt";
import { ErrorMessage, Sheet } from "../components";
import { EnvelopeGroups } from "../EnvelopeGroups";
import { EnvelopePlanImport } from "../EnvelopePlanImport";
import { Feedback } from "../Feedback";
import { IncomeRules } from "../IncomeRules";
import { InstallApp } from "../InstallApp";
import {
  CheckIcon,
  ExportIcon,
  GroupsIcon,
  HomeIcon,
  IncomeIcon,
  InfoIcon,
  InstallIcon,
  MessageIcon,
  MoonIcon,
  PersonIcon,
  PlanIcon,
  RestoreIcon,
  SignOutIcon,
  TagIcon,
  UserIcon,
  VersionIcon,
} from "../icons";
import { NewBudget } from "../NewBudget";
import { MenuItem, PageMenu } from "../PageMenu";
import { PayeeSettings } from "../PayeeSettings";
import { AccountInfo } from "../SignInSettings";
import { TagSettings } from "../TagSettings";

interface PageProps {
  budget: Budget;
  data: BudgetData;
  /** All of the user's budgets, newest first. */
  budgets: BudgetSummary[];
  userId: string;
  email: string;
  displayName: string;
  /** The browser's install offer, when it has one (Install on Phone). */
  install: (() => Promise<void>) | null;
  installHelp: InstallHelp;
  /** On a phone, closes the option's sheet (pages that finish, like Budgets, call it). */
  closeSheet?: () => void;
  onDeleteAccount: DeleteAccount;
}

interface Option {
  section: ManageSection;
  title: string;
  /** One short line under the title: what the page does. */
  description: string;
  Icon: () => JSX.Element;
  /** The option's page. */
  Page: (props: PageProps) => JSX.Element;
}

/** Restore from Backup: New budget, on its backup file choice (v0.77.0). */
function RestorePage({ closeSheet, ...props }: PageProps) {
  return (
    <NewBudget
      {...props}
      initialStart="file"
      onCancel={closeSheet ?? (() => window.location.replace(manageHref()))}
    />
  );
}

const ACCOUNT: Option = {
  section: "account",
  title: "Account Info",
  description: "Your display name, email and password",
  Icon: UserIcon,
  Page: AccountInfo,
};

/**
 * Manage's list, in its groups (v0.52.0). Budgets' description is the
 * open budget's name, and Settings ends with Sign out and Information with the version
 * (rows that open no page).
 */
const GROUPS: { title: string; options: Option[] }[] = [
  {
    title: "Settings",
    options: [
      {
        section: "appearance",
        title: "Appearance",
        description: "Light, dark or match this device",
        Icon: MoonIcon,
        Page: AppearanceSettings,
      },
      {
        section: "install",
        title: "Install on Phone",
        description: "Put EnoughMoney on your home screen",
        Icon: InstallIcon,
        Page: ({ install, installHelp }) => <InstallApp install={install} help={installHelp} />,
      },
      ACCOUNT,
    ],
  },
  {
    title: "Budget",
    options: [
      {
        section: "budgets",
        title: "Budgets",
        description: "The open budget's name",
        Icon: HomeIcon,
        Page: BudgetsPage,
      },
      {
        section: "groups",
        title: "Envelopes",
        description: "Add, rename and order groups and envelopes",
        Icon: GroupsIcon,
        Page: EnvelopeGroups,
      },
      {
        section: "plan",
        title: "Import Envelope Plan",
        description: "Upload Planned amounts for a month",
        Icon: PlanIcon,
        Page: EnvelopePlanImport,
      },
      {
        section: "backup",
        title: "Backup",
        description: "Save all your data to a file",
        Icon: ExportIcon,
        Page: BackupExport,
      },
      {
        section: "restore",
        title: "Restore from Backup",
        description: "Make a new budget from a backup file",
        Icon: RestoreIcon,
        Page: RestorePage,
      },
    ],
  },
  {
    title: "Transactions",
    options: [
      {
        section: "payees",
        title: "Payees",
        description: "Names suggested when you add a transaction",
        Icon: PersonIcon,
        Page: PayeeSettings,
      },
      {
        section: "tags",
        title: "Tags",
        description: "Labels for your transactions",
        Icon: TagIcon,
        Page: TagSettings,
      },
      {
        section: "income-rules",
        title: "Income Rules",
        description: "Mark matching deposits as Income",
        Icon: IncomeIcon,
        Page: IncomeRules,
      },
    ],
  },
  {
    title: "Information",
    options: [
      {
        section: "about",
        title: "About EnoughMoney",
        description: "What the app is for",
        Icon: InfoIcon,
        Page: About,
      },
      {
        // The Budget page's Getting started checklist links here (v0.70.0).
        section: "getting-started",
        title: "Getting Started",
        description: "Setting up a budget, step by step",
        Icon: CheckIcon,
        Page: GettingStartedHelp,
      },
      {
        // Also the "Give Feedback" link that ends every page.
        section: "feedback",
        title: "Give Feedback",
        description: "Report a problem or suggest an idea",
        Icon: MessageIcon,
        Page: Feedback,
      },
    ],
  },
];

const OPTIONS = GROUPS.flatMap((g) => g.options);

/**
 * Manage: a greeting, then a list of options, each at its own address
 * ("#manage/tags"). On a phone an option opens in a bottom sheet over the
 * list (v0.52.0); on a desktop the list stays on the left and the option
 * opens beside it (Envelopes when none is chosen).
 */
export function ManagePage({
  budget,
  data,
  budgets,
  userId,
  email,
  displayName,
  onSignOut,
  onDeleteAccount,
  desktop = false,
  section = null,
  install,
  installHelp,
}: {
  budget: Budget;
  data: BudgetData;
  budgets: BudgetSummary[];
  userId: string;
  email: string;
  displayName: string;
  onSignOut: () => Promise<void>;
  onDeleteAccount: DeleteAccount;
  desktop?: boolean;
  /** The open option, from the URL; null shows only the list. */
  section?: ManageSection | null;
  install: (() => Promise<void>) | null;
  installHelp: InstallHelp;
}) {
  const signOut = useAsyncAction(onSignOut);
  const shown = section ?? (desktop ? "groups" : null);
  const option = OPTIONS.find((o) => o.section === shown) ?? null;
  const pageProps = {
    budget,
    data,
    budgets,
    userId,
    email,
    displayName,
    onDeleteAccount,
    install,
    installHelp,
  };

  // Whether the open sheet was opened from the list here: closing it then
  // goes Back (so Back does not reopen it). Opened by a link from elsewhere
  // (Give Feedback, Edit groups), closing it replaces its address with the
  // list's instead.
  const [fromList, setFromList] = useState(false);
  const [lastSection, setLastSection] = useState(section);
  if (section !== lastSection) {
    // Updating state while rendering is React's way to follow a prop.
    setLastSection(section);
    setFromList(lastSection === null && section !== null);
  }
  const closeSheet = () => {
    if (fromList) window.history.back();
    else window.location.replace(manageHref());
  };

  return (
    <section className="page-view stack manage-page" aria-labelledby="manage-title">
      <PageMenu label="Manage menu">
        <MenuItem disabled={signOut.pending} onSelect={() => signOut.run()}>
          Sign out
        </MenuItem>
      </PageMenu>
      <CardDebt data={data} />
      {/* For screen readers only (v0.52.0): the greeting heads the page. */}
      <h1 id="manage-title" className="visually-hidden">
        Manage
      </h1>
      <p className="manage-greeting">{greeting(displayName, email)}</p>

      <div className="manage-layout">
        <nav className="manage-list" aria-label="Manage options">
          {GROUPS.map((group) => (
            <OptionGroup
              key={group.title}
              title={group.title}
              options={group.options}
              shown={shown}
              budgetName={data.household.name}
            >
              {group.title === "Settings" ? (
                <li>
                  <button
                    className="manage-row"
                    type="button"
                    disabled={signOut.pending}
                    onClick={() => signOut.run()}
                  >
                    <span className="settings-row-icon" aria-hidden="true">
                      <SignOutIcon />
                    </span>
                    <span className="settings-row-copy">
                      <strong>Sign Out</strong>
                      <small>Leave EnoughMoney on this device</small>
                    </span>
                  </button>
                </li>
              ) : group.title === "Information" ? (
                <li className="manage-row manage-version">
                  <span className="settings-row-icon" aria-hidden="true">
                    <VersionIcon />
                  </span>
                  <span className="settings-row-copy">
                    <strong>Version</strong>
                    <small>{APP_VERSION}</small>
                  </span>
                </li>
              ) : undefined}
            </OptionGroup>
          ))}
          <ErrorMessage error={signOut.error} />
        </nav>

        {desktop && option && (
          <div className="manage-detail">
            {/* key: each page starts fresh (a half-typed form is not carried over). */}
            <option.Page key={option.section} {...pageProps} />
          </div>
        )}
      </div>

      {!desktop && (
        <Sheet
          open={option !== null}
          label={option?.title ?? "Manage"}
          className="sheet bottom manage-sheet"
          onClose={() => {
            if (option) closeSheet();
          }}
        >
          {() => (
            <div className="manage-sheet-body">
              <div className="sheet-handle" aria-hidden="true" />
              <header className="sheet-header">
                <span className="sheet-eyebrow">Manage</span>
                <button
                  className="sheet-close"
                  type="button"
                  aria-label="Close"
                  onClick={closeSheet}
                >
                  ×
                </button>
              </header>
              <SheetPage
                key={option!.section}
                option={option!}
                {...pageProps}
                closeSheet={closeSheet}
              />
            </div>
          )}
        </Sheet>
      )}
    </section>
  );
}

/** An option's page in the phone's sheet. */
function SheetPage({ option, ...props }: PageProps & { option: Option }) {
  return <option.Page {...props} />;
}

function OptionGroup({
  title,
  options,
  shown,
  budgetName,
  children,
}: {
  title: string;
  options: Option[];
  shown: ManageSection | null;
  /** The open budget's name, shown as Budgets' description. */
  budgetName: string;
  /** Rows after the options (Sign Out, Version). */
  children?: JSX.Element;
}) {
  const id = `manage-group-${title.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <section className="manage-group" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <ul>
        {options.map(({ section, title: name, description, Icon }) => (
          <li key={section}>
            <a
              className="manage-row"
              href={manageHref(section)}
              aria-current={section === shown ? "page" : undefined}
            >
              <span className="settings-row-icon" aria-hidden="true">
                <Icon />
              </span>
              <span className="settings-row-copy">
                <strong>{name}</strong>
                <small>{section === "budgets" ? budgetName : description}</small>
              </span>
              <span className="settings-row-chevron" aria-hidden="true">
                ›
              </span>
            </a>
          </li>
        ))}
        {children}
      </ul>
    </section>
  );
}
