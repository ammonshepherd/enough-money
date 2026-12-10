import { useLayoutEffect, useRef } from "react";
import type { NoticeState } from "../controllers/useNotice";
import { NOTICE_MS } from "../models/notices";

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
        {notice?.text}
      </p>
      <div
        ref={ref}
        // key: each notice starts its fade in and out again.
        key={notice?.id ?? 0}
        className={notice ? "notice-toast open" : "notice-toast"}
        popover="manual"
        aria-hidden="true"
        style={{ animationDuration: `160ms, 300ms`, animationDelay: `0ms, ${NOTICE_MS - 300}ms` }}
        onClick={onDismiss}
      >
        {notice && (
          <>
            <svg className="notice-check" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
            <span>{notice.text}</span>
          </>
        )}
      </div>
    </>
  );
}
