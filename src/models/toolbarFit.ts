/**
 * How many of a toolbar's buttons fit on one line (v0.62.2, the ticked-rows
 * bar): the buttons keep their order, and when not all of them fit, a More
 * button takes the space after the ones shown and holds the rest.
 *
 * `widths` are the buttons' widths in order, `more` the More button's,
 * `gap` the space between two buttons and `room` the line's width (all in
 * pixels). Display only.
 */
export function fittingCount(
  widths: readonly number[],
  more: number,
  gap: number,
  room: number,
): number {
  const lineOf = (count: number) =>
    widths.slice(0, count).reduce((sum, width) => sum + width, 0) + gap * Math.max(0, count - 1);
  if (lineOf(widths.length) <= room) return widths.length;
  for (let count = widths.length - 1; count > 0; count--) {
    if (lineOf(count) + gap + more <= room) return count;
  }
  return 0;
}
