import { installOfferKey } from "../src/models/installOffer.ts";

/**
 * A Playwright storage state in which the install overlay (v0.70.0) was
 * already seen on this "device", so it never covers what a UI test or a
 * landing picture is doing. `e2e/install.spec.ts` clears it to test the
 * overlay itself.
 */
export function installOfferSeen(origin: string) {
  return {
    cookies: [],
    origins: [{ origin, localStorage: [{ name: installOfferKey, value: "1" }] }],
  };
}
