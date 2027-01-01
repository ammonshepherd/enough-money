/**
 * Focus the control inside `box` marked `data-autofocus` and, in a text
 * field, select its text, so typing replaces it. Does nothing when nothing
 * is marked.
 */
export function focusMarked(box: HTMLElement | null) {
  const marked = box?.querySelector<HTMLElement>("[data-autofocus]");
  marked?.focus();
  if (marked instanceof HTMLInputElement) marked.select();
}
