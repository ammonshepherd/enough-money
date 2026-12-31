import { Money } from "../components";

const STAR = "M12 1l2.6 8.4L23 12l-8.4 2.6L12 23l-2.6-8.4L1 12l8.4-2.6z";

/** A small four-point star; its colour comes from the CSS (.saved-star). */
export const Star = () => (
  <svg className="saved-star" width="9" height="9" viewBox="0 0 24 24" aria-hidden="true">
    <path d={STAR} />
  </svg>
);

/**
 * Saved as the first cell on line 2 of an envelope row (v0.64.1, in place of
 * the sparkly pill): solid purple with a gold star once money is saved, quiet
 * and outlined at $0.00. On a desktop it is the Saved column.
 */
export function SavedCell({ cents }: { cents: number }) {
  return (
    <span className={cents > 0 ? "cell saved" : "cell saved zero"}>
      <span className="cell-label">
        <Star />
        Saved
      </span>{" "}
      <Money cents={cents} />
    </span>
  );
}

/**
 * Saved under what is left, for Compact rows on a phone (which hide line 2):
 * "★ $300.00 saved", and nothing at $0.00.
 */
export function SavedLine({ cents }: { cents: number }) {
  if (cents <= 0) return null;
  return (
    <span className="saved-line">
      <Star />
      <Money cents={cents} /> saved
    </span>
  );
}
