import { useCallback, useEffect, useState } from "react";
import { NOTICE_MS, noticeText } from "../models/notices";

/** The notice showing now; `id` changes with each one, so the same words show again. */
export interface NoticeState {
  id: number;
  text: string;
}

/**
 * The app's one notice (see src/models/notices.ts): `show` replaces any
 * notice showing with a new one, which goes by itself after NOTICE_MS;
 * `dismiss` takes it away sooner.
 */
export function useNotice() {
  const [notice, setNotice] = useState<NoticeState | null>(null);

  const show = useCallback((text: string) => {
    setNotice((current) => ({ id: (current?.id ?? 0) + 1, text: noticeText(text) }));
  }, []);
  const dismiss = useCallback(() => setNotice(null), []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  return { notice, show, dismiss };
}
