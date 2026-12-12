import type { InstallHelp } from "../models/installHelp";
import { InstallIcon } from "./icons";

/** Safari's steps on an iPhone or iPad. */
function AppleSteps() {
  return (
    <ol className="install-steps">
      <li>
        Open <strong>enoughmoney.app/app</strong> in Safari.
      </li>
      <li>
        Tap <strong>Share</strong> (the square with an arrow pointing up).
      </li>
      <li>
        Scroll down and tap <strong>Add to Home Screen</strong>.
      </li>
      <li>
        Tap <strong>Add</strong>.
      </li>
    </ol>
  );
}

/** Chrome's steps on an Android phone. */
function AndroidSteps() {
  return (
    <ol className="install-steps">
      <li>
        Open <strong>enoughmoney.app/app</strong> in Chrome.
      </li>
      <li>
        Tap the menu <strong>⋮</strong> at the top right.
      </li>
      <li>
        Tap <strong>Add to Home screen</strong>, then <strong>Install</strong>.
      </li>
    </ol>
  );
}

/**
 * Manage → Install on Phone (v0.68.4): puts EnoughMoney on the home
 * screen. The browser's own Install offer when it has one, else the steps
 * for this phone (or for both kinds), or a word that it is installed.
 */
export function InstallApp({
  help,
  install,
}: {
  help: InstallHelp;
  install: (() => Promise<void>) | null;
}) {
  return (
    <section className="list-card install-page" aria-labelledby="install-title">
      <div className="section-heading">
        <h2 id="install-title">Install on Phone</h2>
      </div>
      {help === "installed" ? (
        <p role="status">EnoughMoney is installed on this device. Open it from your home screen.</p>
      ) : (
        <>
          <p>
            Installed, EnoughMoney opens from your home screen like any other app, in its own
            window.
          </p>
          {help === "prompt" && install ? (
            <div className="form-actions">
              <button className="primary-button" type="button" onClick={() => void install()}>
                <InstallIcon /> Install EnoughMoney
              </button>
            </div>
          ) : help === "ios" ? (
            <AppleSteps />
          ) : (
            <>
              <h3>iPhone or iPad</h3>
              <AppleSteps />
              <h3>Android</h3>
              <AndroidSteps />
            </>
          )}
        </>
      )}
    </section>
  );
}
