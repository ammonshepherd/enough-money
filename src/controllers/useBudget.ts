import { useCallback, useEffect, useRef, useState } from "react";
import { browserStorage } from "../models/collapsedGroups";
import { loadCurrentBudget, saveCurrentBudget } from "../models/currentBudget";
import type { DataStore } from "../models/dataStore";
import type { BudgetSummary, NewBudget } from "../models/household";
import type { NoticeLeft } from "../models/notices";
import type { BudgetData } from "../models/types";
import { messageOf } from "./errors";
import { requireName } from "./input";

export type BudgetState =
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "noHousehold" }
  /** The open budget, and all of the user's budgets, newest first (it among them). */
  | { status: "ready"; data: BudgetData; budgets: BudgetSummary[] };

type Notify = (text: string, left?: NoticeLeft | null) => void;

export interface Budget {
  state: BudgetState;
  /**
   * Runs a change against the store, then reloads so every page sees it.
   * With `predict`, pages show the predicted data at once (an optimistic
   * update); the reload then replaces it, or undoes it if the change failed.
   * Resolves to the reloaded data, or null if it could not be reloaded.
   */
  change: (
    apply: (store: DataStore, data: BudgetData) => Promise<void>,
    predict?: (data: BudgetData) => BudgetData,
  ) => Promise<BudgetData | null>;
  /** Makes a budget (v0.77.0) and resolves to its id; it is not opened yet. */
  createBudget: (budget: NewBudget) => Promise<string>;
  /** Opens another of the user's budgets on this device, and remembers it. */
  openBudget: (householdId: string) => Promise<void>;
  /**
   * Loads the open budget and the list of budgets again. When the open one
   * is gone (left or deleted), the newest opens; with none, noHousehold.
   */
  reload: () => Promise<void>;
  /**
   * Runs something against the store that is not budget data, such as the
   * household's people (Manage → Budgets), without reloading the budget.
   */
  query: <T>(run: (store: DataStore) => Promise<T>) => Promise<T>;
  /** Emails a message to the owner (Manage → Send feedback); changes no data. */
  sendFeedback: (message: string) => Promise<void>;
  /** Manage → Account Info → Change password (the store checks the current one first); changes no data. */
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  /** Manage → Account Info → Change email: emails confirmation links; changes no data. */
  changeEmail: (currentPassword: string, newEmail: string) => Promise<void>;
  /** Manage → Account Info: the user's display name ("" removes it); changes no data. */
  setDisplayName: (name: string) => Promise<void>;
  /**
   * Shows the brief notice saying what an action did ("Transaction saved");
   * call it once the action succeeded. `left` adds what the envelopes it
   * touched have left (`envelopesLeft` in notices.ts).
   */
  notify: Notify;
}

/** The budget with this id, else (gone, or no id) the user's newest, with the list of all. */
async function loadOpen(store: DataStore, householdId: string | null): Promise<BudgetState> {
  const [budgets, data] = await Promise.all([
    store.listBudgets(),
    householdId === null ? null : store.load(householdId),
  ]);
  const newest = budgets[0];
  const shown = data ?? (newest ? await store.load(newest.id) : null);
  return shown ? { status: "ready", data: shown, budgets } : { status: "noHousehold" };
}

/**
 * Loads the signed-in user's open budget (the one last open on this device,
 * v0.77.0, else the newest) and applies changes to it. After each change the
 * data is reloaded from the store, so what the pages show is always what was
 * saved.
 */
export function useBudget(store: DataStore, userId: string, notify: Notify = () => {}): Budget {
  const [state, setState] = useState<BudgetState>({ status: "loading" });
  // The budget to load, and the number of the load asked for last: an
  // answer to an earlier one is dropped, so a slow reload of one budget
  // never lands on top of another just opened.
  const openId = useRef<string | null>(null);
  const lastLoad = useRef(0);

  // Saved on every load, not only when chosen: a budget someone else shares
  // later is newer, and must not take this one's place.
  const remember = useCallback(
    (householdId: string) => {
      if (loadCurrentBudget(browserStorage(), userId) !== householdId) {
        saveCurrentBudget(browserStorage(), userId, householdId);
      }
      openId.current = householdId;
    },
    [userId],
  );

  /** Loads the data again and shows it; resolves to it, or null if that failed. */
  const refresh = useCallback(async () => {
    const mine = ++lastLoad.current;
    let next: BudgetState;
    try {
      next = await loadOpen(store, openId.current);
    } catch (error) {
      next = { status: "error", error: messageOf(error) };
    }
    if (mine === lastLoad.current) {
      if (next.status === "ready") remember(next.data.household.id);
      setState(next);
    }
    return next.status === "ready" ? next.data : null;
  }, [store, remember]);
  const reload = useCallback(async () => {
    await refresh();
  }, [refresh]);

  // First load. `active` ignores a result that arrives after unmounting.
  useEffect(() => {
    let active = true;
    const loads = lastLoad;
    openId.current = loadCurrentBudget(browserStorage(), userId);
    const mine = ++loads.current;
    loadOpen(store, openId.current).then(
      (next) => {
        if (!active || mine !== loads.current) return;
        if (next.status === "ready") remember(next.data.household.id);
        setState(next);
      },
      (error: unknown) => active && setState({ status: "error", error: messageOf(error) }),
    );
    return () => {
      active = false;
    };
  }, [store, userId, remember]);

  const openBudget = useCallback(
    async (householdId: string) => {
      remember(householdId);
      setState({ status: "loading" });
      await refresh();
    },
    [refresh, remember],
  );

  const change = useCallback(
    async (
      apply: (store: DataStore, data: BudgetData) => Promise<void>,
      predict?: (data: BudgetData) => BudgetData,
    ) => {
      if (state.status !== "ready") throw new Error("Budget is not loaded");
      if (predict) setState({ ...state, data: predict(state.data) });
      try {
        await apply(store, state.data);
      } catch (error) {
        await refresh();
        throw error;
      }
      return refresh();
    },
    [store, state, refresh],
  );

  const createBudget = useCallback(
    async (budget: NewBudget) => {
      const name = requireName(budget.name, "Budget name");
      return store.createBudget({ ...budget, name });
    },
    [store],
  );

  const query = useCallback(<T>(run: (s: DataStore) => Promise<T>) => run(store), [store]);

  const sendFeedback = useCallback((message: string) => store.sendFeedback(message), [store]);

  const changePassword = useCallback(
    async (current: string, next: string) => {
      await store.changePassword(current, next);
      notify("Password changed");
    },
    [store, notify],
  );
  const changeEmail = useCallback(
    async (current: string, email: string) => {
      await store.changeEmail(current, email);
      notify("Confirmation links sent");
    },
    [store, notify],
  );

  const setDisplayName = useCallback(
    async (name: string) => {
      await store.setDisplayName(name);
      notify("Display name saved");
    },
    [store, notify],
  );

  return {
    state,
    change,
    createBudget,
    openBudget,
    reload,
    query,
    sendFeedback,
    changePassword,
    changeEmail,
    setDisplayName,
    notify,
  };
}
