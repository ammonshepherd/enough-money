import { useCallback, useEffect, useState } from "react";
import { installHelp, type InstallHelp } from "../models/installHelp";

/** Chrome's install event; it is not in TypeScript's built-in DOM types yet. */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/** Running from the home screen: standard display mode, or iOS Safari's own flag. */
function runningStandalone(): boolean {
  const ios = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return ios || window.matchMedia("(display-mode: standalone)").matches;
}

/**
 * Captures the browser's "install this app" offer so the header can show
 * an Install button. `install` is null when installing is not available.
 * `help` says what Manage → Install on Phone shows (v0.68.4); it turns to
 * "installed" once the browser reports the app installed.
 */
export function useInstallPrompt(): {
  install: (() => Promise<void>) | null;
  help: InstallHelp;
} {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setDeferred(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setDeferred(null);
      setInstalled(true);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    // The cleanup function runs when the component goes away.
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const install = useCallback(async () => {
    if (!deferred) return;
    await deferred.prompt();
    await deferred.userChoice;
    setDeferred(null);
  }, [deferred]);

  const help = installHelp({
    standalone: installed || runningStandalone(),
    canPrompt: deferred !== null,
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
  });

  return { install: deferred ? install : null, help };
}
