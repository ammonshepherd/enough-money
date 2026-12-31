const FIELDS = "input:not([type='checkbox'], [type='hidden']), textarea, select";

/**
 * Scrolls a phone sheet, and nothing else, so the field typed in shows above
 * the keyboard (scrollIntoView also moved it when the field already showed).
 * A sheet that sets scroll-padding (the setup overlay) has something pinned
 * over it, and says how much that covers. There the fields before and after
 * stay in sight too where they fit: an iPhone keyboard's arrows skip a field
 * that is scrolled out of its sheet or covered (WebKit bugs 242060, 273618).
 */
export function keepInSight(sheet: HTMLElement): void {
  const field = document.activeElement;
  // Only a field typed in: a focused button (Next) opens no keyboard.
  if (!field?.matches(FIELDS) || !sheet.contains(field)) return;
  const box = sheet.getBoundingClientRect();
  const { top, bottom } = field.getBoundingClientRect();
  if (!hasPinnedBar(sheet)) {
    const below = bottom - box.bottom;
    if (below > -48) sheet.scrollTop += below + 48;
    return;
  }

  const style = getComputedStyle(sheet);
  const end = box.bottom - (parseFloat(style.scrollPaddingBottom) || 0);
  // How far the sheet may scroll: at least far enough for the field to show
  // at the bottom, at most until it reaches what is pinned at the top.
  const least = bottom + 12 - end;
  const most = top - box.top - (parseFloat(style.scrollPaddingTop) || 0);
  const fields = [...sheet.querySelectorAll(FIELDS)];
  const at = fields.indexOf(field);
  const middle = (other: Element) => {
    const { top: from, bottom: to } = other.getBoundingClientRect();
    return (from + to) / 2;
  };
  const before = fields[at - 1];
  const after = fields[at + 1];
  // The keyboard needs only the middle of the others to show.
  const forAfter = after ? middle(after) + 10 - end : -Infinity;
  const forBefore = before ? middle(before) - 10 - box.top : Infinity;
  // Where both don't fit, the next one wins, then the field itself.
  const scroll = Math.min(Math.max(Math.min(0, forBefore), forAfter, least), most);
  if (Math.abs(scroll) >= 1) sheet.scrollTop += scroll;
}

/** Whether the sheet says something pinned covers part of it. */
export function hasPinnedBar(sheet: HTMLElement): boolean {
  return getComputedStyle(sheet).scrollPaddingBottom !== "auto";
}
