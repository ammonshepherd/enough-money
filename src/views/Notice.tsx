import { useLayoutEffect, useRef } from "react";
import type { NoticeState } from "../controllers/useNotice";
import { moreEnvelopes, spokenNotice } from "../models/notices";
import { EnvelopeIcon } from "./icons";
import { Money } from "./components";

/**
 * The brief notice after an action ("Transaction saved"): a pill at the top
 * of the screen, over everything, even an open dialog or sheet. It is a
 * popover, which the browser puts in its top layer; showing it again after
 * each new notice puts it above anything opened since. Tapping it takes it
 * away sooner. Screen readers hear it through a live region that is always
 * in the page (a hidden popover is not).
 */
export function Notice({
  notice,
  onDismiss,
}: {
  notice: NoticeState | null;
  onDismiss: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    // Older browsers (and jsdom) have no popovers: the pill is then a fixed
    // element with a high z-index (03-layout.css).
    if (!element || typeof element.showPopover !== "function") return;
    if (element.matches(":popover-open")) element.hidePopover();
    if (notice) element.showPopover();
  }, [notice]);

  return (
    <>
      <p className="visually-hidden" role="status">
        {notice && spokenNotice(notice.text, notice.left)}
      </p>
      <div
        ref={ref}
        // key: each notice starts its fade in and out again.
        key={notice?.id ?? 0}
        className={`notice-toast${notice ? " open" : ""}${notice?.left ? " with-left" : ""}`}
        popover="manual"
        aria-hidden="true"
        style={{
          animationDuration: `160ms, 300ms`,
          animationDelay: `0ms, ${(notice?.duration ?? 0) - 300}ms`,
        }}
        onClick={onDismiss}
      >
        {notice && (
          <>
            <svg className="notice-check" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
            <span className="notice-text">{notice.text}</span>
            {notice.left && (
              <div className="notice-left">
                {notice.left.month && <small>{notice.left.month}</small>}
                {notice.left.rows.map((row) => (
                  <div key={row.id} className="notice-envelope">
                    <EnvelopeIcon />
                    <span className="notice-envelope-name">{row.name}</span>
                    <strong>
                      <Money cents={row.left} />
                    </strong>
                  </div>
                ))}
                {notice.left.more > 0 && <small>{moreEnvelopes(notice.left.more)}</small>}
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
