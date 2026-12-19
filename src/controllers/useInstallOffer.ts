import { useState } from "react";
import { browserStorage } from "../models/collapsedGroups";
import type { InstallHelp } from "../models/installHelp";
import {
  installOffer,
  loadInstallOfferSeen,
  saveInstallOfferSeen,
  type InstallOffer,
} from "../models/installOffer";

/**
 * The install overlay (v0.70.0): what it offers while it should show, else
 * null, and `close`, which remembers on this device that it was seen.
 * `ready` is false until there is a budget, so it never covers naming one.
 */
export function useInstallOffer(
  help: InstallHelp,
  ready: boolean,
): { offer: InstallOffer | null; close: () => void } {
  const [seen, setSeen] = useState(() => loadInstallOfferSeen(browserStorage()));
  const close = () => {
    saveInstallOfferSeen(browserStorage());
    setSeen(true);
  };
  const offer = ready && !seen ? installOffer(help, navigator.userAgent) : null;
  return { offer, close };
}
