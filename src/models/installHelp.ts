/**
 * Manage → Install on Phone (v0.68.5): which help the page shows. Display
 * only.
 *
 * - "installed": the app is running from the home screen already.
 * - "prompt": the browser offers to install it (Chrome on Android or a
 *   computer), so an Install button opens that offer.
 * - "ios": an iPhone or iPad, whose browsers never offer it; the page
 *   lists Safari's steps (Share, Add to Home Screen, Add).
 * - "other": anything else; the page lists the steps for both phones.
 */
export type InstallHelp = "installed" | "prompt" | "ios" | "other";

export interface InstallContext {
  /** Running as an installed app (display-mode standalone, or iOS's `navigator.standalone`). */
  standalone: boolean;
  /** The browser's install offer was captured (`beforeinstallprompt`). */
  canPrompt: boolean;
  userAgent: string;
  /** `navigator.maxTouchPoints`: an iPad asking for the desktop site says "Macintosh" but has touch. */
  maxTouchPoints: number;
}

export function installHelp(context: InstallContext): InstallHelp {
  if (context.standalone) return "installed";
  if (context.canPrompt) return "prompt";
  if (isAppleMobile(context.userAgent, context.maxTouchPoints)) return "ios";
  return "other";
}

/** An iPhone, iPod or iPad, including an iPad that reports itself as a Mac. */
export function isAppleMobile(userAgent: string, maxTouchPoints: number): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return true;
  return /Macintosh/i.test(userAgent) && maxTouchPoints > 1;
}
