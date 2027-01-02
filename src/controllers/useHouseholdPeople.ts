import { useCallback, useEffect, useState } from "react";
import {
  checkInvite,
  inviteSentMessage,
  isOwner,
  placesLeft,
  type HouseholdPeople,
  type IncomingInvite,
} from "../models/household";
import type { BudgetData } from "../models/types";
import { currentMonth } from "../models/month";
import { routeHref } from "../models/routes";
import { messageOf } from "./errors";
import type { Budget } from "./useBudget";
import { useBudgets } from "./useBudgets";

/**
 * The open budget's people, on Manage → Budgets: the members and invites, inviting (owner
 * only), cancelling, removing and leaving. Reloaded after every change.
 */
export function useHouseholdPeople(budget: Budget, data: BudgetData, userId: string) {
  const householdId = data.household.id;
  // query and reload are stable (they depend only on the store).
  const { query } = budget;
  const [people, setPeople] = useState<HouseholdPeople | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setPeople(await query((store) => store.loadPeople(householdId)));
      setLoadError(null);
    } catch (error) {
      setLoadError(messageOf(error));
    }
  }, [query, householdId]);

  useEffect(() => {
    let active = true;
    query((store) => store.loadPeople(householdId)).then(
      (loaded) => active && setPeople(loaded),
      (error: unknown) => active && setLoadError(messageOf(error)),
    );
    return () => {
      active = false;
    };
  }, [query, householdId]);

  const owner = people ? isOwner(people, userId) : false;

  return {
    people,
    loadError,
    owner,
    placesLeft: people ? placesLeft(people) : 0,

    /** Resolves to what to tell the owner (an email went out, or not). */
    invite: async (text: string) => {
      if (!people) throw new Error("The budget is not loaded");
      const email = checkInvite(people, userId, text);
      try {
        const outcome = await budget.query((store) => store.inviteMember(householdId, email));
        budget.notify("Invite sent");
        return inviteSentMessage(email, outcome);
      } finally {
        await reload();
      }
    },

    cancelInvite: async (inviteId: string) => {
      try {
        await budget.query((store) => store.cancelInvite(inviteId));
        budget.notify("Invite cancelled");
      } finally {
        await reload();
      }
    },

    removeMember: async (memberId: string) => {
      try {
        await budget.query((store) => store.removeMember(householdId, memberId));
        budget.notify("Member removed");
      } finally {
        await reload();
      }
    },

    /** Afterwards the newest budget left opens, or Name your budget with none. */
    leave: async () => {
      await budget.query((store) => store.leaveHousehold(householdId));
      window.location.hash = routeHref("budget", currentMonth());
      await budget.reload();
    },
  };
}

/**
 * Invites to the signed-in user's email, on Manage → Budgets and on the Name
 * your budget page. Joining opens the budget joined; the user's own stay.
 */
export function useIncomingInvites(budget: Budget) {
  const { query } = budget;
  const { open } = useBudgets(budget, null);
  const [invites, setInvites] = useState<IncomingInvite[]>([]);

  const reload = useCallback(async () => {
    setInvites(await query((store) => store.incomingInvites()));
  }, [query]);

  useEffect(() => {
    let active = true;
    query((store) => store.incomingInvites()).then(
      (loaded) => active && setInvites(loaded),
      // Not being able to list invites must not stand in the way: none show.
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [query]);

  return {
    invites,
    accept: async ({ id, householdName }: IncomingInvite) => {
      await open(await budget.query((store) => store.acceptInvite(id)), `Joined ${householdName}`);
    },
    decline: async (inviteId: string) => {
      try {
        await budget.query((store) => store.declineInvite(inviteId));
        budget.notify("Invite declined");
      } finally {
        await reload();
      }
    },
  };
}
