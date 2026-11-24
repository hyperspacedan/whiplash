"use client";

import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { useEffect, useId, useRef, type RefObject } from "react";
import { useModalContainment } from "../custom/useModalContainment";

const BTN =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-[13px] font-medium text-foreground transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
const PRIMARY =
  "inline-flex h-8 items-center gap-1.5 rounded-md bg-brand px-3 text-[13px] font-medium text-white transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand dark:text-[#0e0e10]";

type Props = {
  /** The confirm copy, or null while closed. */
  text: string | null;
  onImport: () => void;
  onCancel: () => void;
  /** Focus goes here once the dialog has gone (the Import JSON button). */
  returnFocusRef: RefObject<HTMLElement | null>;
};

/** Asks before an import replaces a board other people are on. Focus starts on Cancel. */
export function ImportConfirm({ text, onImport, onCancel, returnFocusRef }: Props) {
  return <AnimatePresence>{text !== null && <Body text={text} onImport={onImport} onCancel={onCancel} returnFocusRef={returnFocusRef} />}</AnimatePresence>;
}

function Body({ text, onImport, onCancel, returnFocusRef }: Props & { text: string }) {
  const reduce = useReducedMotion();
  const isPresent = useIsPresent();
  const id = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus({ preventScroll: true });
    const back = returnFocusRef;
    return () => back.current?.focus({ preventScroll: true });
  }, [returnFocusRef]);

  const modal = useModalContainment(panelRef, onCancel, isPresent);
  const rise = reduce ? 0 : 4;

  return (
    <motion.div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/40"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15, ease: "easeOut" }}
      inert={!isPresent}
      {...modal}
    >
      <div className="flex min-h-full items-center justify-center p-4">
        <motion.div
          ref={panelRef}
          data-testid="import-confirm"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${id}-heading`}
          tabIndex={-1}
          className="w-full max-w-[420px] rounded-xl border border-border bg-surface text-foreground shadow-[var(--shadow-md)] outline-none"
          initial={{ opacity: 0, y: rise }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: rise }}
          transition={{ duration: 0.15, ease: "easeOut" }}
        >
          <div className="flex flex-col gap-4 px-5 py-4">
            <h2 id={`${id}-heading`} className="text-[15px] font-semibold tracking-tight">
              Replace this board?
            </h2>
            <p data-testid="import-confirm-text" className="text-[13px] leading-[19px] text-muted">
              {text}
            </p>
          </div>
          <footer className="flex items-center justify-end gap-3 border-t border-border px-5 py-3">
            <button ref={cancelRef} type="button" data-testid="import-confirm-cancel" className={BTN} onClick={onCancel}>
              Cancel
            </button>
            <button type="button" data-testid="import-confirm-import" className={PRIMARY} onClick={onImport}>
              Import
            </button>
          </footer>
        </motion.div>
      </div>
    </motion.div>
  );
}
