import { useCallback, useEffect, useState } from "react";
import { NOTICE_MS, NOTICE_WITH_LEFT_MS, noticeText } from "../models/notices";

/** The notice showing now; `id` changes with each one, so the same words show again. */
export interface NoticeState {
  id: number;
  text: string;
  /** What the envelopes it touched have left, one line each (`leftLines`); often none. */
  left: string[];
  /** How long it stays, in milliseconds. */
  duration: number;
}

/**
 * The app's one notice (see src/models/notices.ts): `show` replaces any
 * notice showing with a new one, which goes by itself (sooner
 * when it has no `left` lines); `dismiss` takes it away sooner.
 */
export function useNotice() {
  const [notice, setNotice] = useState<NoticeState | null>(null);

  const show = useCallback((text: string, left: string[] = []) => {
    setNotice((current) => ({
      id: (current?.id ?? 0) + 1,
      text: noticeText(text),
      left: left.map(noticeText),
      duration: left.length > 0 ? NOTICE_WITH_LEFT_MS : NOTICE_MS,
    }));
  }, []);
  const dismiss = useCallback(() => setNotice(null), []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), notice.duration);
    return () => window.clearTimeout(timer);
  }, [notice]);

  return { notice, show, dismiss };
}
