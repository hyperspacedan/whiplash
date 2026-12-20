"use client";

import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { isStepAvailable, placeCard, resolveTarget, stepFrom, type Rect } from "../../tour/geometry";
import { TOUR_STEPS, type TourStep } from "../../tour/steps";
import { useModalContainment } from "../custom/useModalContainment";

const BTN =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-[13px] font-medium text-foreground transition-colors hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
const PRIMARY =
  "inline-flex h-8 items-center gap-1.5 rounded-md bg-brand px-3 text-[13px] font-medium text-white transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand dark:text-[#0e0e10]";
const LINK =
  "mr-auto rounded-md px-1 text-[13px] font-medium text-muted transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

/** Space between the target and the spotlight ring. */
const PAD = 6;
/** Card size used until the real card has been measured. */
const CARD_FALLBACK = { width: 320, height: 180 };
const DIM = "rgb(0 0 0 / 0.55)";

export type TourCloseReason = "done" | "skip";

type Props = {
  open: boolean;
  onClose: (reason: TourCloseReason) => void;
  /** Defaults to TOUR_STEPS; exists for tests. */
  steps?: readonly TourStep[];
};

/** Guided tour of the board: a spotlight on one part of the UI at a time with a callout card. */
export function BoardTour({ open, onClose, steps = TOUR_STEPS }: Props) {
  // Each opening gets a fresh Body (starting at the first step), even while the last one animates out.
  const [run, setRun] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setRun((r) => r + 1);
  }
  return <AnimatePresence>{open && <Body key={run} onClose={onClose} steps={steps} />}</AnimatePresence>;
}

type View = { rect: Rect | null; hasPrev: boolean; hasNext: boolean; vw: number; vh: number };

const sameRect = (a: Rect | null, b: Rect | null) =>
  a === b || (!!a && !!b && a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height);
const sameView = (a: View, b: View) =>
  sameRect(a.rect, b.rect) && a.hasPrev === b.hasPrev && a.hasNext === b.hasNext && a.vw === b.vw && a.vh === b.vh;

function Body({ onClose, steps }: { onClose: Props["onClose"]; steps: readonly TourStep[] }) {
  const reduce = useReducedMotion();
  const isPresent = useIsPresent();
  const id = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  const available = useCallback((i: number) => isStepAvailable(steps[i]), [steps]);
  const [index, setIndex] = useState(() => stepFrom(-1, 1, available, steps.length) ?? 0);
  const [view, setView] = useState<View | null>(null);
  const [cardSize, setCardSize] = useState<{ width: number; height: number } | null>(null);
  // Position moves animate only once the card has been measured and placed for real, so the
  // first open does not drift from the fallback spot to the measured one.
  const [settled, setSettled] = useState(false);
  // Focus stays on Next, so step changes are announced through a live region. It stays empty
  // until the first move: on open the dialog's label and description already announce step 1.
  const [moved, setMoved] = useState(false);

  // Close once: a late resize or a double click must not report twice.
  const closedRef = useRef(false);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  const close = useCallback((reason: TourCloseReason) => {
    if (closedRef.current) return;
    closedRef.current = true;
    onCloseRef.current(reason);
  }, []);

  // Re-read the target; if it has gone (window narrowed, panel hidden) move to the next step or finish.
  const sync = useCallback(() => {
    if (closedRef.current) return;
    if (!available(index)) {
      const to = stepFrom(index, 1, available, steps.length);
      if (to === null) close("done");
      else {
        setIndex(to);
        setMoved(true);
      }
      return;
    }
    const next: View = {
      rect: resolveTarget(steps[index]),
      hasPrev: stepFrom(index, -1, available, steps.length) !== null,
      hasNext: stepFrom(index, 1, available, steps.length) !== null,
      vw: window.innerWidth,
      vh: window.innerHeight,
    };
    setView((prev) => (prev && sameView(prev, next) ? prev : next));
  }, [available, close, index, steps]);

  useLayoutEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- measuring the DOM (external) for the current step
    sync();
    window.addEventListener("resize", sync);
    window.addEventListener("scroll", sync, true);
    return () => {
      window.removeEventListener("resize", sync);
      window.removeEventListener("scroll", sync, true);
    };
  }, [sync]);

  // Targets can move or resize without a window event (the status pill's text changes while the
  // server wakes, shifting the top bar): watch the step's targets and their parents.
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => sync());
    const watched = new Set<Element>();
    for (const t of steps[index].targets) {
      const el = document.querySelector(`[data-tour="${t}"]`);
      if (!el) continue;
      watched.add(el);
      if (el.parentElement) watched.add(el.parentElement);
    }
    for (const el of watched) ro.observe(el);
    return () => ro.disconnect();
  }, [index, steps, sync]);

  // Measure the card after each step renders so placement uses its real height.
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el || el.offsetWidth === 0 || el.offsetHeight === 0) return;
    const size = { width: el.offsetWidth, height: el.offsetHeight };
    if (cardSize && !settled) {
      // The measured placement has been rendered (without animation): later moves may animate.
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot flag after the first measured layout
      setSettled(true);
    }
    setCardSize((s) => (s && s.width === size.width && s.height === size.height ? s : size));
  }, [index, view, cardSize, settled]);

  // Give focus back to whatever had it before the tour opened, as soon as the tour starts
  // leaving (not on unmount: a replay opened during the exit animation owns focus by then).
  const [before] = useState(() => document.activeElement);
  useEffect(() => {
    if (isPresent) return;
    if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
  }, [isPresent, before]);

  useEffect(() => {
    nextRef.current?.focus({ preventScroll: true });
  }, [index]);

  const go = (dir: 1 | -1) => {
    if (closedRef.current) return;
    const to = stepFrom(index, dir, available, steps.length);
    if (to !== null) {
      setIndex(to);
      setMoved(true);
    } else if (dir === 1) close("done");
  };

  const modal = useModalContainment(cardRef, () => close("skip"), isPresent);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && !e.altKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      go(e.key === "ArrowRight" ? 1 : -1);
    }
    modal.onKeyDown(e);
  };

  const step = steps[index];
  const spot = view?.rect
    ? { left: view.rect.left - PAD, top: view.rect.top - PAD, width: view.rect.width + PAD * 2, height: view.rect.height + PAD * 2 }
    : null;
  const vp = view ? { width: view.vw, height: view.vh } : { width: window.innerWidth, height: window.innerHeight };
  const place = placeCard(spot, cardSize ?? CARD_FALLBACK, vp);
  const rise = reduce ? 0 : 6;
  const move = reduce ? { duration: 0 } : { duration: 0.25, ease: "easeOut" as const };
  const cardMove = settled ? move : { duration: 0 };

  return (
    <motion.div
      data-testid="tour-backdrop"
      className="fixed inset-0 z-[60]"
      initial={{ opacity: 0, backgroundColor: spot ? "rgb(0 0 0 / 0)" : DIM }}
      animate={{ opacity: 1, backgroundColor: spot ? "rgb(0 0 0 / 0)" : DIM }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
      inert={!isPresent}
      {...modal}
      onKeyDown={onKeyDown}
    >
      {spot && (
        <motion.div
          data-testid="tour-spotlight"
          aria-hidden="true"
          className="pointer-events-none absolute rounded-lg ring-2 ring-brand"
          style={{ boxShadow: `0 0 0 9999px ${DIM}` }}
          initial={{ opacity: 0, ...spot }}
          animate={{ opacity: 1, ...spot }}
          transition={{ ...move, opacity: { duration: 0.2 } }}
        />
      )}
      <motion.div
        ref={cardRef}
        data-testid="tour-card"
        data-side={place.side}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-body`}
        tabIndex={-1}
        className="absolute w-80 rounded-xl border border-border bg-surface text-foreground shadow-[var(--shadow-md)] outline-none"
        initial={{ opacity: 0, y: rise, left: place.left, top: place.top }}
        animate={{ opacity: 1, y: 0, left: place.left, top: place.top }}
        exit={{ opacity: 0, y: rise }}
        transition={{ ...cardMove, opacity: { duration: 0.15 } }}
      >
        <motion.div
          key={step.id}
          className="flex flex-col gap-2 px-5 pt-4 pb-3"
          initial={{ opacity: 0, y: reduce ? 0 : 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
        >
          <p data-testid="tour-progress" className="text-[12px] font-medium text-muted tabular-nums">
            {index + 1} of {steps.length}
          </p>
          <h2 id={`${id}-title`} data-testid="tour-title" className="text-[15px] font-semibold tracking-tight">
            {step.title}
          </h2>
          <p id={`${id}-body`} className="text-[13px] leading-[19px] text-muted">
            {step.body}
          </p>
        </motion.div>
        <p data-testid="tour-live" aria-live="polite" aria-atomic="true" className="sr-only">
          {moved ? `Step ${index + 1} of ${steps.length}. ${step.title}. ${step.body}` : ""}
        </p>
        <footer className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
          <button type="button" data-testid="tour-skip" className={LINK} onClick={() => close("skip")}>
            Skip tour
          </button>
          <button type="button" data-testid="tour-back" className={BTN} disabled={!view?.hasPrev} onClick={() => go(-1)}>
            Back
          </button>
          <button ref={nextRef} type="button" data-testid="tour-next" className={PRIMARY} onClick={() => go(1)}>
            {view && !view.hasNext ? "Done" : "Next"}
          </button>
        </footer>
      </motion.div>
    </motion.div>
  );
}
