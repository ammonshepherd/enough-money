/**
 * Install overlay (v0.70.0, `docs/proposals/onboarding.md`): the first time
 * the app opens on a device with a budget named, it offers to install
 * EnoughMoney. Display only.
 *
 * "Once" is per device, not per person (decided 2026-12-15): one
 * localStorage key, set when the overlay is closed in any way. Any storage
 * failure means "not seen", so at worst it shows again.
 */
import type { KeyValueStorage } from "./collapsedGroups";
import type { InstallHelp } from "./installHelp";

export const installOfferKey = "em.installOffer.seen";

/**
 * What the overlay offers: "prompt" opens the browser's own Install offer;
 * "steps" links to Manage → Install on Phone's steps (an iPhone or iPad, or
 * an Android browser with no offer).
 */
export type InstallOffer = "prompt" | "steps";

/**
 * What to offer, or null for no overlay: never once installed, and not on
 * a computer whose browser has no Install offer (there are no steps to
 * give it).
 */
export function installOffer(help: InstallHelp, userAgent: string): InstallOffer | null {
  if (help === "prompt") return "prompt";
  if (help === "ios") return "steps";
  if (help === "other" && /Android/i.test(userAgent)) return "steps";
  return null;
}

/** Whether the overlay was already closed on this device; false when unknown. */
export function loadInstallOfferSeen(storage: KeyValueStorage | null): boolean {
  try {
    return storage?.getItem(installOfferKey) === "1";
  } catch {
    return false;
  }
}

/** Remembers that the overlay was closed. Failures are ignored. */
export function saveInstallOfferSeen(storage: KeyValueStorage | null): void {
  try {
    storage?.setItem(installOfferKey, "1");
  } catch {
    // Storage full or blocked: it may show again next time.
  }
}
