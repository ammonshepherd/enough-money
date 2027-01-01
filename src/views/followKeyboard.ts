import { DESKTOP_QUERY } from "../models/layoutPrefs";

const FIELDS = "input:not([type='checkbox'], [type='hidden']), textarea, select";

/** A change in height this big is a keyboard opening or closing. */
const KEYBOARD = 100;

/** How long after an amount is left, or the bar pressed, a tap may still land. */
const TAP_MS = 400;

/**
 * Fits an open sheet to what the on-screen keyboard leaves (the visual
 * viewport), so what is under the field being typed in can be scrolled to.
 * Only the phone styles read the two variables (05-sheets.css). When the
 * keyboard opens the sheet gets shorter, which can leave the field just
 * tapped below its new bottom, so the sheet then scrolls that field back
 * into sight (v0.69.1; iOS scrolls only the page, not the sheet).
 *
 * A sheet with a pinned bar (the setup overlay) also gets `data-typing`
 * while a field is typed in (v0.74.0), for the styles to move the bar out of
 * the way. It is not plain `:focus`: pressing the bar takes the focus from
 * the field, and the bar must not move from under the finger; and iOS can
 * close its keyboard and leave the field focused.
 *
 * Returns the function that stops it.
 */
export function followKeyboard(sheet: HTMLElement, viewport: VisualViewport): () => void {
  let height = viewport.height;
  let pressed = false;
  let timer: number | undefined;
  // While a press of the bar settles, which can hand the focus back.
  let settling: number | undefined;

  const fit = () => {
    sheet.style.setProperty("--sheet-room", `${viewport.height}px`);
    sheet.style.setProperty("--sheet-top", `${viewport.offsetTop}px`);
  };
  const startTyping = () => {
    if (pressed || settling || !typedIn(sheet) || !hasPinnedBar(sheet)) return;
    clearTimeout(timer);
    sheet.toggleAttribute("data-typing", true);
  };
  const stopTyping = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      // Held down: decided once it is let go.
      if (!pressed) sheet.toggleAttribute("data-typing", false);
    }, TAP_MS);
  };

  const onResize = () => {
    const change = viewport.height - height;
    height = viewport.height;
    fit();
    if (change > 0) {
      // Closing: nothing to scroll to, and a tap on the bar may be under way.
      if (change > KEYBOARD) stopTyping();
      return;
    }
    if (change < -KEYBOARD) startTyping();
    requestAnimationFrame(() => keepInSight(sheet));
  };
  // Going from field to field with the keyboard already open resizes
  // nothing. At once, not in the next frame: Safari decides then which
  // fields its arrows can reach.
  const onFocus = () => {
    startTyping();
    const phone = !window.matchMedia(DESKTOP_QUERY).matches;
    if (phone && hasPinnedBar(sheet)) keepInSight(sheet);
  };
  const onBlur = (event: FocusEvent) => {
    const to = event.relatedTarget;
    if (!(to instanceof Element && to.matches(FIELDS))) stopTyping();
  };
  const onPress = (event: PointerEvent) => {
    pressed = event.target instanceof Element && event.target.closest("nav") !== null;
    clearTimeout(settling);
    settling = undefined;
  };
  const onRelease = () => {
    if (!pressed) return;
    pressed = false;
    settling = window.setTimeout(() => (settling = undefined), TAP_MS);
    if (!typedIn(sheet)) stopTyping();
  };

  fit();
  const stop = new AbortController();
  const { signal } = stop;
  viewport.addEventListener("resize", onResize, { signal });
  viewport.addEventListener("scroll", fit, { signal });
  sheet.addEventListener("focusin", onFocus, { signal });
  sheet.addEventListener("focusout", onBlur, { signal });
  sheet.addEventListener("pointerdown", onPress, { signal });
  // On the window: the finger may slide off the sheet.
  window.addEventListener("pointerup", onRelease, { signal });
  window.addEventListener("pointercancel", onRelease, { signal });
  return () => {
    stop.abort();
    clearTimeout(timer);
    clearTimeout(settling);
    sheet.removeAttribute("data-typing");
    sheet.style.removeProperty("--sheet-room");
    sheet.style.removeProperty("--sheet-top");
  };
}

/**
 * Keeps a field on the page itself, such as a Budget row's Planned, above the
 * keyboard (v0.75.0): tapping the cell swaps in the field, and iOS does not
 * scroll to a field focused that way until the first digit. Returns the
 * function that stops it.
 */
export function keepAboveKeyboard(field: HTMLElement, viewport: VisualViewport): () => void {
  let height = viewport.height;
  const onResize = () => {
    const opened = viewport.height - height < -KEYBOARD;
    height = viewport.height;
    if (!opened) return;
    const hidden = field.getBoundingClientRect().bottom - viewport.offsetTop - viewport.height;
    if (hidden > -24) window.scrollBy(0, hidden + 24);
  };
  viewport.addEventListener("resize", onResize);
  return () => viewport.removeEventListener("resize", onResize);
}

/** The sheet's field being typed in, if any: a focused button opens no keyboard. */
function typedIn(sheet: HTMLElement): Element | null {
  const field = document.activeElement;
  return field?.matches(FIELDS) && sheet.contains(field) ? field : null;
}

/**
 * Scrolls a phone sheet, and nothing else, so the field typed in shows above
 * the keyboard (scrollIntoView also moved it when the field already showed).
 * A sheet that sets scroll-padding (the setup overlay) has something pinned
 * over it, and says how much that covers. There the fields before and after
 * stay in sight too where they fit: an iPhone keyboard's arrows skip a field
 * that is scrolled out of its sheet or covered (WebKit bugs 242060, 273618).
 */
function keepInSight(sheet: HTMLElement): void {
  const field = typedIn(sheet);
  if (!field) return;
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
function hasPinnedBar(sheet: HTMLElement): boolean {
  return getComputedStyle(sheet).scrollPaddingBottom !== "auto";
}
