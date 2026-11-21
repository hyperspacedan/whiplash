"use client";

import { X } from "lucide-react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import {
  useEffect,
  useId,
  useReducer,
  useRef,
  useState,
  type FocusEvent,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { getDefsMap, saveComponentDef } from "@/doc/componentDefs";
import { ROLE_LABELS, ROLES, type Role } from "@/domain/roles";
import { MAX_DRAWING_BYTES, MAX_SHAPES } from "@/domain/shapes";
import { DrawingSvg } from "@/drawing/DrawingSvg";
import { useBoard } from "../editor/BoardContext";
import { DrawingPad } from "./DrawingPad";
import { isolateKey } from "./isolateKey";
import { initialPadState, padReducer } from "./padReducer";

const FIELD =
  "h-8 w-full rounded-md border border-border bg-background px-2.5 text-[13px] text-foreground placeholder:text-subtle focus:border-brand focus:ring-2 focus:ring-brand-soft focus:outline-none";
const LABEL = "text-[12px] font-medium text-muted";
const BTN =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-[13px] font-medium text-foreground transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
const PRIMARY =
  "inline-flex h-8 items-center gap-1.5 rounded-md bg-brand px-3 text-[13px] font-medium text-white transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand dark:text-[#0e0e10]";

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Turn a `saveComponentDef` error ("<path>: <zod message>") into user-facing copy. */
export function friendlySaveError(error: string, input: { name: string; shapeCount: number }): string {
  const path = error.slice(0, error.indexOf(":"));
  if (path === "name") return input.name.trim() === "" ? "Name is required" : "Name must be 60 characters or fewer";
  if (path === "description") return "Description must be 500 characters or fewer";
  if (path === "drawing") {
    if (input.shapeCount > MAX_SHAPES) return `Drawing is too large (max ${MAX_SHAPES} shapes)`;
    return `Drawing is too large (max ${Math.round(MAX_DRAWING_BYTES / 1024)} KB)`;
  }
  if (path.startsWith("drawing.")) return "The drawing contains an invalid shape";
  return "Couldn't save this component";
}

const focusables = (root: HTMLElement | null) => Array.from(root?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);

type Props = { open: boolean; defId?: string | null; onClose: () => void };

/**
 * "+ Custom component" dialog: name, description, role, and a drawing pad for
 * the icon. Edits `defId` when given, else creates a new definition. Nothing is
 * written to the Y.Doc until Save, which writes the whole definition at once.
 */
export function CustomComponentDialog({ open, defId = null, onClose }: Props) {
  return <AnimatePresence>{open && <DialogBody key={defId ?? "new"} defId={defId} onClose={onClose} />}</AnimatePresence>;
}

function DialogBody({ defId, onClose }: { defId: string | null; onClose: () => void }) {
  const { doc, endGesture } = useBoard();
  const reduce = useReducedMotion();
  const isPresent = useIsPresent();
  const headingId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  // Local dialog UI state: the in-progress form and drawing (spec 5.2a); the Y.Doc is written only on save.
  const [existing] = useState(() => (defId ? getDefsMap(doc).get(defId) : undefined));
  const [name, setName] = useState(existing?.name ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [actsLike, setActsLike] = useState<Role>(existing?.actsLike ?? "other");
  const [pad, dispatch] = useReducer(padReducer, existing?.drawing ?? [], initialPadState);
  const [error, setError] = useState<string | null>(null);
  const editing = existing !== undefined;
  // A changed drawing invalidates the last save error (adjusting state during render, not in an effect).
  const [errorShapes, setErrorShapes] = useState(pad.shapes);
  if (errorShapes !== pad.shapes) {
    setErrorShapes(pad.shapes);
    setError(null);
  }
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Initial focus on the name field; on unmount (after the exit animation) focus returns to the opener.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    nameRef.current?.focus();
    return () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  const save = (e: FormEvent) => {
    e.preventDefault();
    endGesture(); // the save is one undo step of its own
    const r = saveComponentDef(doc, {
      id: existing?.id,
      name,
      description,
      actsLike,
      drawing: pad.shapes,
    });
    if (!r.ok) {
      setError(friendlySaveError(r.error, { name, shapeCount: pad.shapes.length }));
      return;
    }
    endGesture();
    onClose();
  };

  // Keys whose target is inside the panel: React handlers inside run first (the inline text
  // input's Escape cancels only the text), then this isolates the key from the canvas.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    isolateKey(e);
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "Tab") {
      const items = focusables(panelRef.current);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  // Safety net for keys whose target is outside the panel (focus fell to <body>): a window
  // capture listener runs before every other listener, so it swallows the key whatever the
  // target and still honours Escape and Tab.
  useEffect(() => {
    if (!isPresent) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const panel = panelRef.current;
      if (!panel || (e.target instanceof Node && panel.contains(e.target))) return;
      e.stopImmediatePropagation();
      if (e.type !== "keydown") return;
      e.preventDefault();
      if (e.key === "Escape") onCloseRef.current();
      else if (e.key === "Tab") {
        const items = focusables(panel);
        (e.shiftKey ? items[items.length - 1] : items[0])?.focus();
      } else panel.focus({ preventScroll: true });
    };
    // Focus moved outside the panel some other way: bring it back.
    const onFocusIn = (e: globalThis.FocusEvent) => {
      const panel = panelRef.current;
      if (panel && e.target instanceof Node && !panel.contains(e.target)) panel.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [isPresent]);

  // Clicking a non-focusable part of the dialog (backdrop, heading, preview) keeps focus in the panel.
  const onMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target instanceof Element && !e.target.closest(`${FOCUSABLE}, label`)) {
      e.preventDefault();
      panelRef.current?.focus({ preventScroll: true });
    }
  };
  // Focus dropped to <body> (e.g. the focused button disabled itself): park it on the panel.
  const onBlurCapture = (e: FocusEvent<HTMLDivElement>) => {
    if (e.relatedTarget !== null) return;
    queueMicrotask(() => {
      const panel = panelRef.current;
      if (panel?.isConnected && (document.activeElement === document.body || document.activeElement === null)) {
        panel.focus({ preventScroll: true });
      }
    });
  };

  const rise = reduce ? 0 : 4;
  return (
    <motion.div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/40"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15, ease: "easeOut" }}
      inert={!isPresent}
      onKeyDown={onKeyDown}
      onKeyUp={isolateKey}
      onMouseDown={onMouseDown}
      onBlurCapture={onBlurCapture}
    >
      <div className="flex min-h-full items-center justify-center p-4">
        <motion.div
          ref={panelRef}
          data-testid="custom-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby={headingId}
          tabIndex={-1}
          className="outline-none w-full max-w-[640px] rounded-xl border border-border bg-surface text-foreground shadow-[var(--shadow-md)]"
          initial={{ opacity: 0, y: rise }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: rise }}
          transition={{ duration: 0.15, ease: "easeOut" }}
        >
          <form onSubmit={save} noValidate>
            <header className="flex items-center justify-between border-b border-border px-5 py-3.5">
              <h2 id={headingId} className="text-[15px] font-semibold tracking-tight">
                {editing ? "Edit custom component" : "New custom component"}
              </h2>
              <button
                type="button"
                aria-label="Close"
                onClick={onClose}
                className="inline-flex size-7 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand"
              >
                <X size={16} aria-hidden />
              </button>
            </header>

            <div className="flex flex-col gap-4 px-5 py-4">
              <div className="grid grid-cols-[96px_1fr] items-center gap-x-3 gap-y-2.5">
                <label htmlFor={`${headingId}-name`} className={LABEL}>
                  Name <span aria-hidden className="text-danger">*</span>
                </label>
                <input
                  ref={nameRef}
                  id={`${headingId}-name`}
                  data-testid="custom-name"
                  value={name}
                  maxLength={60}
                  required
                  aria-invalid={error === "Name is required" || undefined}
                  autoComplete="off"
                  placeholder="e.g. Vitess cluster"
                  onChange={(e) => {
                    setName(e.target.value);
                    setError(null);
                  }}
                  className={FIELD}
                />
                <label htmlFor={`${headingId}-desc`} className={LABEL}>
                  Description
                </label>
                <input
                  id={`${headingId}-desc`}
                  data-testid="custom-description"
                  value={description}
                  maxLength={500}
                  autoComplete="off"
                  placeholder="What it is and how it behaves"
                  onChange={(e) => setDescription(e.target.value)}
                  className={FIELD}
                />
                <label htmlFor={`${headingId}-role`} className={LABEL}>
                  Acts like
                </label>
                <div className="flex items-center gap-2.5">
                  <select
                    id={`${headingId}-role`}
                    data-testid="custom-acts-like"
                    value={actsLike}
                    onChange={(e) => setActsLike(e.target.value as Role)}
                    className={FIELD.replace("w-full", "w-44")}
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                  <span className="text-[12px] text-muted">Used by the design rules</span>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <span className={LABEL}>Icon</span>
                <div className="flex flex-wrap items-start gap-5">
                  <div className="min-w-0 flex-1 basis-[300px]">
                    <DrawingPad state={pad} dispatch={dispatch} />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <span className={LABEL}>Preview at node size</span>
                    <div data-testid="custom-preview" className="wl-node">
                      <div className="flex items-center gap-2.5">
                        <span className="grid size-8 flex-none place-items-center rounded-lg border border-border bg-surface">
                          <DrawingSvg shapes={pad.shapes} size={26} title={name || "Custom"} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13px] leading-5 font-medium">{name.trim() || "Untitled"}</div>
                          <div className="truncate text-[11px] leading-4 text-muted">{ROLE_LABELS[actsLike]}</div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <footer className="flex items-center gap-3 border-t border-border px-5 py-3">
              <p data-testid="custom-error" role="alert" className="min-w-0 flex-1 text-[13px] text-danger">
                {error}
              </p>
              <button type="button" data-testid="custom-cancel" className={BTN} onClick={onClose}>
                Cancel
              </button>
              <button type="submit" data-testid="custom-save" className={PRIMARY}>
                {editing ? "Save" : "Create"}
              </button>
            </footer>
          </form>
        </motion.div>
      </div>
    </motion.div>
  );
}
