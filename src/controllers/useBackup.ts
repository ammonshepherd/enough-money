import { useState } from "react";
import {
  backupFileName,
  BackupError,
  parseBackup,
  summarizeBackup,
  type Backup,
  type BackupSummary,
} from "../models/backup";
import { todayIso } from "../models/month";
import type { BudgetData } from "../models/types";
import type { Budget } from "./useBudget";

/** Large enough for years of a household's transactions. */
const MAX_FILE_BYTES = 20_000_000;

/** Hands the browser a file to save. */
function download(fileName: string, contents: string): void {
  const url = URL.createObjectURL(new Blob([contents], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  // Give the browser a moment to start the download before freeing it.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Saves everything in one of the user's budgets to a JSON file. */
export async function downloadBackup(
  budget: Budget,
  householdId: string,
): Promise<{ fileName: string; summary: BackupSummary }> {
  const backup = await budget.query((store) => store.exportBackup(householdId));
  const fileName = backupFileName(todayIso());
  download(fileName, `${JSON.stringify(backup, null, 2)}\n`);
  budget.notify("Backup downloaded");
  return { fileName, summary: summarizeBackup(backup) };
}

/** Manage → Backup: saves everything in the open budget to one JSON file. */
export function useBackup(budget: Budget, data: BudgetData) {
  const [exported, setExported] = useState<{ fileName: string; summary: BackupSummary } | null>(
    null,
  );

  return {
    exported,
    exportAll: async () => setExported(await downloadBackup(budget, data.household.id)),
  };
}

/**
 * A backup file chosen for a new budget, checked as soon as it is chosen.
 * Nothing is saved by choosing one, so this is also how to check a backup.
 */
export function useBackupFile() {
  const [chosen, setChosen] = useState<{
    fileName: string;
    backup: Backup;
    summary: BackupSummary;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  return {
    chosen,
    error,
    choose: async (file: File | null) => {
      setChosen(null);
      setError(null);
      if (!file) return;
      if (file.size > MAX_FILE_BYTES) {
        setError("That file is too large for an EnoughMoney backup (over 20 MB).");
        return;
      }
      try {
        const backup = parseBackup(await file.text());
        setChosen({ fileName: file.name, backup, summary: summarizeBackup(backup) });
      } catch (problem) {
        if (problem instanceof BackupError) setError(problem.message);
        else throw problem;
      }
    },
  };
}
