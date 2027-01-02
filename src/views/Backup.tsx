import { useAsyncAction } from "../controllers/useAsyncAction";
import { useBackup } from "../controllers/useBackup";
import type { Budget } from "../controllers/useBudget";
import { describeBackup } from "../models/backup";
import type { BudgetData } from "../models/types";
import { ErrorMessage } from "./components";

/** Manage → Backup: export everything to one file. */
export function BackupExport({ budget, data }: { budget: Budget; data: BudgetData }) {
  const backup = useBackup(budget, data);
  const exportAll = useAsyncAction(backup.exportAll);

  return (
    <section className="list-card" aria-labelledby="backup-title">
      <div className="section-heading">
        <h2 id="backup-title">Backup</h2>
      </div>
      <p className="empty-state">
        Save everything in this budget to one file: accounts (closed ones too), envelopes and
        groups, every month’s Planned, Assigned and Saved, all transactions with their envelopes,
        splits, transfers and reconciled marks, income rules and bank CSV settings.
      </p>
      <div className="button-row">
        <button
          className="primary-button"
          type="button"
          disabled={exportAll.pending}
          onClick={() => exportAll.run()}
        >
          Export all data
        </button>
      </div>
      <ErrorMessage error={exportAll.error} />
      {backup.exported && (
        <p className="notice" role="status">
          Saved {backup.exported.fileName}: {describeBackup(backup.exported.summary)}.
        </p>
      )}
      <p className="empty-state">
        To load a backup file, use Restore from Backup under Budget on Manage. It becomes a new
        budget.
      </p>
    </section>
  );
}
