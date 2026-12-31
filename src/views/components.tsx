import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useAsyncAction } from "../controllers/useAsyncAction";
import { formatCents, formatSignedCents, type Cents } from "../models/money";
import { DESKTOP_QUERY } from "../models/layoutPrefs";
import { PencilIcon } from "./icons";
import { focusMarked } from "./focusMarked";
import { AmountInput } from "./AmountInput";

/**
 * A Spent amount: money out of an envelope, so shown with a minus ("−$45.20",
 * "$0.00" when nothing is spent), in the surrounding colour rather than red.
 */
export function SpentAmount({ cents }: { cents: Cents }) {
  return <span className="money">{formatSignedCents(-cents)}</span>;
}

/** A formatted amount; negative amounts are shown in red. */
export function Money({ cents, className = "" }: { cents: Cents; className?: string }) {
  return (
    <span className={`money ${cents < 0 ? "negative" : ""} ${className}`.trim()}>
      {formatCents(cents)}
    </span>
  );
}

/**
 * A modal <dialog> sheet. Its content is built only while open (children is a
 * function), so a form inside starts fresh each time.
 */
export function Sheet({
  open,
  label,
  onClose,
  className = "sheet",
  locked = false,
  children,
}: {
  open: boolean;
  label: string;
  /** Escape does not close it (the setup overlay closes only from its own buttons). */
  locked?: boolean;
  /**
   * "sheet" (centred) by default; "sheet bottom" sits at the bottom of the
   * screen. On a phone both hang from the top (05-sheets.css).
   */
  className?: string;
  onClose: () => void;
  children: () => ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  // A <dialog> opens with showModal(), which React has no prop for.
  useEffect(() => {
    const element = dialog.current;
    if (open && element && !element.open) {
      // The same <dialog> is reused: start at its top, not where it was
      // last scrolled to (v0.69.1).
      element.scrollTop = 0;
      element.showModal();
      // showModal focuses the first field; a field marked data-autofocus wins.
      focusMarked(element);
    }
    if (!open && element?.open) element.close();
  }, [open]);

  // Phone: the sheet fits the part of the screen the on-screen keyboard
  // leaves (the visual viewport), so what is under the field being typed in
  // can be scrolled to. Only the phone styles read these (05-sheets.css).
  // When the keyboard opens the sheet gets shorter, which can leave the
  // field just tapped below its new bottom, so the sheet then scrolls that
  // field back into sight (v0.69.1; iOS scrolls only the page, not the sheet).
  useEffect(() => {
    const element = dialog.current;
    const viewport = window.visualViewport;
    if (!open || !element || !viewport) return;
    const fit = () => {
      element.style.setProperty("--sheet-room", `${viewport.height}px`);
      element.style.setProperty("--sheet-top", `${viewport.offsetTop}px`);
    };
    const showField = () => {
      const field = document.activeElement;
      // Only a field typed in: a focused button (Next) opens no keyboard.
      if (!field?.matches("input, textarea, select") || !element.contains(field)) return;
      // Scroll the sheet alone (scrollIntoView also moved it when the
      // field already showed), leaving room for what follows the field.
      // A sheet with a bar pinned along its bottom (the setup overlay) says
      // how much it covers with scroll-padding ("auto" otherwise), and a
      // field that needs the next one in sight too, with scroll-margin.
      const sheet = element.getBoundingClientRect();
      const { top, bottom } = field.getBoundingClientRect();
      const pinned = getComputedStyle(element);
      const covered = parseFloat(pinned.scrollPaddingBottom) || 0;
      const after = parseFloat(getComputedStyle(field).scrollMarginBottom) || 12;
      const room = Math.max(48, covered + after);
      const below = bottom - sheet.bottom;
      const above = sheet.top + (parseFloat(pinned.scrollPaddingTop) || 0) - top;
      if (below > -room) element.scrollTop += below + room;
      else if (above > 0) element.scrollTop -= above;
    };
    const refit = () => {
      fit();
      requestAnimationFrame(showField);
    };
    // Going from field to field with the keyboard already open resizes
    // nothing, and iOS leaves the next field behind the pinned bar (v0.74.0).
    const refocus = () => {
      const covered = parseFloat(getComputedStyle(element).scrollPaddingBottom) || 0;
      if (covered > 0 && !window.matchMedia(DESKTOP_QUERY).matches) {
        requestAnimationFrame(showField);
      }
    };
    fit();
    viewport.addEventListener("resize", refit);
    viewport.addEventListener("scroll", fit);
    element.addEventListener("focusin", refocus);
    return () => {
      viewport.removeEventListener("resize", refit);
      viewport.removeEventListener("scroll", fit);
      element.removeEventListener("focusin", refocus);
      element.style.removeProperty("--sheet-room");
      element.style.removeProperty("--sheet-top");
    };
  }, [open]);

  return (
    <dialog
      ref={dialog}
      className={className}
      aria-label={label}
      // Escape closes the dialog itself; keep React's state in step. React
      // passes a sheet's close event up to a sheet it sits in (Manage →
      // Envelopes → a group), so only this dialog's own closing counts.
      onClose={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onCancel={(event) => {
        if (locked) event.preventDefault();
      }}
    >
      {open && children()}
    </dialog>
  );
}

export function ErrorMessage({ error }: { error: string | null }) {
  return error ? (
    <p className="error-message" role="alert">
      {error}
    </p>
  ) : null;
}

/**
 * A one-field form (an amount or a name) with a submit button. The field
 * clears after a successful submit; errors appear underneath.
 */
export function SingleFieldForm({
  label,
  button,
  onSubmit,
  inputMode = "decimal",
  placeholder,
  initialValue = "",
}: {
  label: string;
  button: string;
  onSubmit: (value: string) => Promise<void>;
  inputMode?: "decimal" | "text";
  placeholder?: string;
  initialValue?: string;
}) {
  const [value, setValue] = useState(initialValue);
  const action = useAsyncAction(onSubmit);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if ((await action.run(value)).ok) setValue(initialValue);
  };

  return (
    <form className="form" onSubmit={submit}>
      <div className="form-row">
        <label className="field">
          {label}
          {inputMode === "decimal" ? (
            <AmountInput
              value={value}
              placeholder={placeholder}
              onChange={(text) => {
                setValue(text);
                action.clearError();
              }}
            />
          ) : (
            <input
              value={value}
              inputMode={inputMode}
              placeholder={placeholder}
              onChange={(event) => {
                setValue(event.target.value);
                action.clearError();
              }}
            />
          )}
        </label>
        <button className="secondary-button" type="submit" disabled={action.pending}>
          {button}
        </button>
      </div>
      <ErrorMessage error={action.error} />
    </form>
  );
}

/**
 * A sheet's title with a pencil button to rename it, or (`row`) a list row's
 * name that is renamed by tapping it. While renaming, Enter or leaving the
 * field saves (when it changed); Escape puts the name back. Neither acts
 * while an IME is still composing a word (v0.65.1).
 */
export function EditableTitle({
  name,
  label,
  onSave,
  row = false,
}: {
  name: string;
  /** "Envelope name" or "Group name": the field's label. */
  label: string;
  onSave: (name: string) => Promise<void>;
  row?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(name);
  const action = useAsyncAction(onSave);
  // Enter saves and the field then loses focus: save only once.
  const saving = useRef(false);

  const commit = async () => {
    if (saving.current) return;
    if (text.trim() === name) {
      setEditing(false);
      action.clearError();
      return;
    }
    saving.current = true;
    const result = await action.run(text);
    saving.current = false;
    if (result.ok) setEditing(false);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // While an IME (Japanese, Chinese or Korean typing) is building a word,
    // Enter picks the word and Escape drops it: leave both to the IME.
    // keyCode 229 catches Safari, which clears isComposing too early.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      event.preventDefault();
      void commit();
    } else if (event.key === "Escape") {
      // Only undo the typing; do not close the sheet.
      event.preventDefault();
      setText(name);
      setEditing(false);
      action.clearError();
    }
  };

  const startEditing = () => {
    setText(name);
    setEditing(true);
  };

  if (!editing && row) {
    return (
      <button
        className="row-name"
        type="button"
        aria-label={`Rename ${name}`}
        onClick={startEditing}
      >
        <span className="item-title">{name}</span>
        <PencilIcon />
      </button>
    );
  }
  if (!editing) {
    return (
      <div className="editable-title">
        <h2>{name}</h2>
        <button
          className="title-edit"
          type="button"
          aria-label={`Rename ${name}`}
          onClick={startEditing}
        >
          <PencilIcon />
        </button>
      </div>
    );
  }
  return (
    <div className="editable-title editing">
      <input
        className={row ? "title-input row" : "title-input"}
        aria-label={label}
        maxLength={100}
        autoFocus
        value={text}
        onFocus={(event) => event.target.select()}
        onChange={(event) => {
          setText(event.target.value);
          action.clearError();
        }}
        onKeyDown={onKeyDown}
        onBlur={() => void commit()}
      />
      <ErrorMessage error={action.error} />
    </div>
  );
}
