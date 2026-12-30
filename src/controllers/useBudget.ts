import { useCallback, useEffect, useState } from "react";
import type { DataStore } from "../models/dataStore";
import type { NoticeLeft } from "../models/notices";
import type { BudgetData } from "../models/types";
import { messageOf } from "./errors";
import { requireName } from "./input";

export type BudgetState =
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "noHousehold" }
  | { status: "ready"; data: BudgetData };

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
  createHousehold: (name: string) => Promise<void>;
  reload: () => Promise<void>;
  /**
   * Runs something against the store that is not budget data, such as the
   * household's people (Manage → Household), without reloading the budget.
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

const toState = (data: BudgetData | null): BudgetState =>
  data ? { status: "ready", data } : { status: "noHousehold" };

/**
 * Loads the signed-in household's budget and applies changes to it. After
 * each change the data is reloaded from the store, so what the pages show is
 * always what was saved.
 */
export function useBudget(store: DataStore, notify: Notify = () => {}): Budget {
  const [state, setState] = useState<BudgetState>({ status: "loading" });

  /** Loads the data again and shows it; resolves to it, or null if that failed. */
  const refresh = useCallback(async () => {
    try {
      const data = await store.load();
      setState(toState(data));
      return data;
    } catch (error) {
      setState({ status: "error", error: messageOf(error) });
      return null;
    }
  }, [store]);
  const reload = useCallback(async () => {
    await refresh();
  }, [refresh]);

  // First load. `active` ignores a result that arrives after unmounting.
  useEffect(() => {
    let active = true;
    store.load().then(
      (data) => active && setState(toState(data)),
      (error: unknown) => active && setState({ status: "error", error: messageOf(error) }),
    );
    return () => {
      active = false;
    };
  }, [store]);

  const change = useCallback(
    async (
      apply: (store: DataStore, data: BudgetData) => Promise<void>,
      predict?: (data: BudgetData) => BudgetData,
    ) => {
      if (state.status !== "ready") throw new Error("Budget is not loaded");
      if (predict) setState({ status: "ready", data: predict(state.data) });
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

  const createHousehold = useCallback(
    async (name: string) => {
      await store.createHousehold(requireName(name, "Budget name"));
      await reload();
    },
    [store, reload],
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
    createHousehold,
    reload,
    query,
    sendFeedback,
    changePassword,
    changeEmail,
    setDisplayName,
    notify,
  };
}
