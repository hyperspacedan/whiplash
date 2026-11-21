"use client";

import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useId, useRef, useSyncExternalStore } from "react";
import { countInstances } from "../../doc/componentDefs";
import { useComponentDef } from "../../hooks/useComponentDefs";
import { useBoard } from "../editor/BoardContext";
import { useModalContainment } from "./useModalContainment";

/** The def awaiting confirmation; `name` is its name when the confirm opened. */
export type DeleteDefTarget = { defId: string; name: string };

type Props = { target: DeleteDefTarget | null; onConfirm: (defId: string) => void; onCancel: () => void };

const BTN =
  "inline-flex h-8 items-center rounded-md border border-border bg-surface px-3 text-[13px] font-medium text-foreground transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
const DANGER =
  "inline-flex h-8 items-center rounded-md bg-danger px-3 text-[13px] font-medium text-white transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand dark:text-[#0e0e10]";

/** "2 components on this board use it. They become …" (singular for one). */
export function deleteDefMessage(count: number): string {
  const one = count === 1;
  return (
    `${count} component${one ? "" : "s"} on this board ${one ? "uses" : "use"} it. ` +
    `${one ? "It becomes" : "They become"} “Custom (deleted)” and ${one ? "keeps its label" : "keep their labels"}.`
  );
}

/**
 * In-page confirmation before deleting a definition that nodes still use (never `confirm()`).
 * Keys are contained like the custom component dialog's, so nothing reaches the canvas.
 */
export function DeleteDefConfirm({ target, onConfirm, onCancel }: Props) {
  return (
    <AnimatePresence>
      {target && <ConfirmBody key={target.defId} target={target} onConfirm={onConfirm} onCancel={onCancel} />}
    </AnimatePresence>
  );
}

function ConfirmBody({ target, onConfirm, onCancel }: { target: DeleteDefTarget } & Omit<Props, "target">) {
  const { doc, store } = useBoard();
  // Live while open: a peer may add or remove instances, or rename the def.
  const getCount = useCallback(() => countInstances(doc, target.defId), [doc, target.defId]);
  const count = useSyncExternalStore(store.subscribe, getCount, () => 0);
  const name = useComponentDef(target.defId)?.name ?? target.name;
  const reduce = useReducedMotion();
  const isPresent = useIsPresent();
  const headingId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const noRef = useRef<HTMLButtonElement>(null);
  const modal = useModalContainment(panelRef, onCancel, isPresent);

  // Initial focus on the safe choice; on unmount focus returns to the opener if it still exists.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    noRef.current?.focus();
    return () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  const rise = reduce ? 0 : 4;
  return (
    <motion.div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15, ease: "easeOut" }}
      inert={!isPresent}
      {...modal}
    >
      <motion.div
        ref={panelRef}
        data-testid="delete-def-confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={`${headingId}-msg`}
        tabIndex={-1}
        className="w-full max-w-[400px] rounded-xl border border-border bg-surface text-foreground shadow-[var(--shadow-md)] outline-none"
        initial={{ opacity: 0, y: rise }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: rise }}
        transition={{ duration: 0.15, ease: "easeOut" }}
      >
        <div className="px-5 pt-4 pb-3">
          <h2 id={headingId} className="truncate text-[15px] font-semibold tracking-tight">
            Delete “{name}”?
          </h2>
          <p id={`${headingId}-msg`} className="mt-1.5 text-[13px] leading-5 text-muted">
            {deleteDefMessage(count)}
          </p>
        </div>
        <footer className="flex justify-end gap-2 border-t border-border px-5 py-3">
          <button ref={noRef} type="button" data-testid="delete-def-confirm-no" className={BTN} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" data-testid="delete-def-confirm-yes" className={DANGER} onClick={() => onConfirm(target.defId)}>
            Delete component
          </button>
        </footer>
      </motion.div>
    </motion.div>
  );
}
