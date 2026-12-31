import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAsyncAction } from "../controllers/useAsyncAction";
import { ErrorMessage, Sheet } from "./components";

/**
 * An overlay that goes a step at a time: first-time setup (SetupOverlay) and
 * planning a month (PlanMonthOverlay). A heading with the step's number,
 * the step itself, then a bar along the bottom with one button on the left
 * (Back) and one on the right (Next). The right one submits the form
 * `formId`, so Enter in the form's field works too.
 */
export function StepsSheet({
  label,
  className = "",
  index,
  count,
  detail,
  title,
  intro,
  locked = false,
  onClose,
  left,
  next,
  formId,
  children,
}: {
  label: string;
  className?: string;
  /** The step on screen, from 0. */
  index: number;
  count: number;
  /** After "Step N of 3 · ", such as the month being planned. */
  detail?: string;
  title: string;
  intro: ReactNode;
  /** No × and Escape does nothing: the step's own buttons are the only way out. */
  locked?: boolean;
  onClose?: () => void;
  left: { label: string; onClick: () => void } | null;
  next: { label: string; disabled: boolean };
  formId: string;
  children: ReactNode;
}) {
  // Each step starts at its top, not where the one before was scrolled to.
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sheet = content.current?.closest("dialog");
    if (sheet) sheet.scrollTop = 0;
  }, [index]);

  return (
    <Sheet
      open
      label={label}
      className={`sheet setup-overlay ${className}`.trim()}
      locked={locked}
      onClose={() => onClose?.()}
    >
      {() => (
        <div className="setup" ref={content}>
          <header className="setup-head">
            {!locked && (
              <button className="sheet-close" type="button" aria-label="Close" onClick={onClose}>
                ×
              </button>
            )}
            <p className="eyebrow">
              Step {index + 1} of {count}
              {detail && ` · ${detail}`}
            </p>
            <h2>{title}</h2>
            {intro}
          </header>
          {children}
          <nav className="setup-nav" aria-label={`${label} steps`}>
            {left && (
              <button className="secondary-button setup-back" type="button" onClick={left.onClick}>
                {left.label}
              </button>
            )}
            <button
              className="primary-button setup-next"
              type="submit"
              form={formId}
              disabled={next.disabled}
            >
              {next.label}
            </button>
          </nav>
        </div>
      )}
    </Sheet>
  );
}

/** A small form that adds a name (an envelope to a group, or a group). */
export function AddName({
  label,
  onAdd,
  onAdded,
  autoFocus = false,
}: {
  label: string;
  onAdd: (name: string) => Promise<void>;
  onAdded?: () => void;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState("");
  const add = useAsyncAction(onAdd);
  return (
    <form
      className="setup-add"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!(await add.run(text)).ok) return;
        setText("");
        onAdded?.();
      }}
    >
      <input
        aria-label={label}
        placeholder={label}
        value={text}
        autoFocus={autoFocus}
        onChange={(event) => {
          setText(event.target.value);
          add.clearError();
        }}
      />
      <button className="secondary-button" type="submit" disabled={add.pending}>
        Add
      </button>
      <ErrorMessage error={add.error} />
    </form>
  );
}
