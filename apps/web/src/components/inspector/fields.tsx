"use client";

import { useId, useState, type KeyboardEvent, type ReactNode } from "react";

const CONTROL =
  "w-full rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-[13px] leading-5 text-foreground outline-none placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand-soft aria-[invalid=true]:border-danger";

export function Field({ label, htmlFor, error, errorId, children }: { label: string; htmlFor: string; error?: string | null; errorId?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="text-xs font-medium text-muted">
        {label}
      </label>
      {children}
      {error ? (
        <p id={errorId} role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Draft-buffered input: shows the doc value until edited; Enter/blur commits,
 * Escape reverts. `onCommit` returns an error message to reject the value.
 */
function useDraft(value: string, onCommit: (next: string) => string | null | void, multiline = false) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    // The doc value changed underneath us (e.g. undo): a stale error no longer applies.
    setSeen(value);
    if (draft === null && error !== null) setError(null);
  }

  const commit = () => {
    if (draft === null) return;
    setDraft(null); // always revert the control to the doc value; success updates it
    if (draft === value) return;
    setError(onCommit(draft) ?? null);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      setDraft(null);
      setError(null);
    } else if (e.key === "Enter" && !(multiline && !e.ctrlKey && !e.metaKey)) {
      e.preventDefault();
      commit();
    }
  };
  return {
    error,
    props: {
      value: draft ?? value,
      onChange: (e: { target: { value: string } }) => {
        setDraft(e.target.value);
        setError(null);
      },
      onBlur: commit,
      onKeyDown,
    },
  };
}

export function TextField({ label, testId, value, onCommit, multiline }: { label: string; testId: string; value: string; onCommit: (next: string) => string | null | void; multiline?: boolean }) {
  const id = useId();
  const { props, error } = useDraft(value, onCommit, multiline);
  const a11y = { "aria-invalid": error ? (true as const) : undefined, "aria-describedby": error ? `${id}-err` : undefined };
  return (
    <Field label={label} htmlFor={id} error={error} errorId={`${id}-err`}>
      {multiline ? (
        <textarea id={id} data-testid={testId} rows={4} className={`${CONTROL} resize-y`} {...a11y} {...props} />
      ) : (
        <input id={id} data-testid={testId} type="text" className={CONTROL} {...a11y} {...props} />
      )}
    </Field>
  );
}

/** Numeric input over `number | null`: empty string means null. */
export function NumberField({ label, testId, errorTestId, invalidMessage, value, onCommit }: { label: string; testId: string; errorTestId: string; invalidMessage: string; value: number | null; onCommit: (next: number | null) => string | null | void }) {
  const id = useId();
  const { props, error } = useDraft(value === null ? "" : String(value), (raw) => {
    const t = raw.trim();
    // Domain errors stay as they are; the inspector shows one friendly message per field.
    if (t === "") return onCommit(null) === null ? null : invalidMessage;
    if (!/^\d+(\.\d+)?$/.test(t)) return invalidMessage;
    return onCommit(Number(t)) === null ? null : invalidMessage;
  });
  return (
    <Field label={label} htmlFor={id}>
      <input
        id={id}
        data-testid={testId}
        type="text"
        inputMode="decimal"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        className={`${CONTROL} font-mono`}
        {...props}
      />
      {error ? (
        <p id={`${id}-err`} data-testid={errorTestId} role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : null}
    </Field>
  );
}
