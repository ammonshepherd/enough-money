import type { InstallOffer as Offer } from "../models/installOffer";
import { manageHref } from "../models/routes";
import { Sheet } from "./components";
import { InstallIcon } from "./icons";

/**
 * The install overlay (v0.70.0): shown once per device, the first time the
 * app opens with a budget named. Install opens the browser's own offer;
 * otherwise "Show me how" opens Manage → Install on Phone's steps. Cancel,
 * Escape and either button all close it for good on this device.
 */
export function InstallOffer({
  offer,
  install,
  onClose,
}: {
  offer: Offer | null;
  install: (() => Promise<void>) | null;
  onClose: () => void;
}) {
  return (
    <Sheet open={offer !== null} label="Install EnoughMoney" onClose={onClose}>
      {() => (
        <section className="install-offer">
          <header className="sheet-header">
            <div>
              <span className="sheet-eyebrow">Welcome</span>
              <h2>Install EnoughMoney</h2>
            </div>
          </header>
          <p>Installed, EnoughMoney opens like any other app, in its own window.</p>
          <div className="form-actions">
            {offer === "prompt" && install ? (
              <button
                className="primary-button"
                type="button"
                onClick={() => {
                  onClose();
                  void install();
                }}
              >
                <InstallIcon /> Install
              </button>
            ) : (
              <a className="primary-button" href={manageHref("install")} onClick={onClose}>
                Show me how
              </a>
            )}
            <button className="secondary-button" type="button" onClick={onClose}>
              Cancel
            </button>
          </div>
        </section>
      )}
    </Sheet>
  );
}
