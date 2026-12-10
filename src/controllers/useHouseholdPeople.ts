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
import { messageOf } from "./errors";
import type { Budget } from "./useBudget";

/**
 * Manage → Household's people: the members and invites, inviting (owner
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
      if (!people) throw new Error("Household is not loaded");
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

    /** Afterwards there is no household: the budget reloads to Create household. */
    leave: async () => {
      await budget.query((store) => store.leaveHousehold(householdId));
      await budget.reload();
    },
  };
}

/**
 * Invites to the signed-in user's email, on Manage → Household and on the
 * Create household page. Joining reloads the budget (now the household
 * joined).
 */
export function useIncomingInvites(budget: Budget) {
  const { query } = budget;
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
    accept: async (inviteId: string) => {
      await budget.query((store) => store.acceptInvite(inviteId));
      await budget.reload();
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
