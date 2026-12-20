"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { localStorageOrNull } from "../../critic/settings";
import { hasSeenTour, markTourSeen } from "../../tour/storage";
import { TOUR_AUTO_START_MS, TOUR_MODAL_RECHECK_MS } from "../../tour/timing";
import { BoardTour } from "./BoardTour";

export { TOUR_AUTO_START_MS };

/** Another dialog (critic settings, custom component, delete confirm) is open: its focus trap would fight the tour's. */
const modalOpen = () => document.querySelector('[aria-modal="true"]') !== null;

type TourApi = { start: () => void; open: boolean };

const TourContext = createContext<TourApi>({ start: () => {}, open: false });

export const useTour = () => useContext(TourContext);

/** Owns the tour's open state. Per browser only: never touches the Y.Doc or awareness. */
export function TourProvider({ children, autoStart = true }: { children?: ReactNode; autoStart?: boolean }) {
  const [open, setOpen] = useState(false);
  const autoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelAuto = useCallback(() => {
    if (autoTimer.current !== null) clearTimeout(autoTimer.current);
    autoTimer.current = null;
  }, []);
  const start = useCallback(() => {
    cancelAuto();
    setOpen(true);
  }, [cancelAuto]);

  useEffect(() => {
    if (!autoStart || hasSeenTour(localStorageOrNull())) return;
    const attempt = () => {
      autoTimer.current = null;
      // Re-check: the tour may have been seen (e.g. via ?) while waiting.
      if (hasSeenTour(localStorageOrNull())) return;
      // Defer, not drop: wait for the other dialog to close, then open.
      if (modalOpen()) autoTimer.current = setTimeout(attempt, TOUR_MODAL_RECHECK_MS);
      else setOpen(true);
    };
    autoTimer.current = setTimeout(attempt, TOUR_AUTO_START_MS);
    return cancelAuto;
  }, [autoStart, cancelAuto]);

  const onClose = useCallback(() => {
    markTourSeen(localStorageOrNull());
    setOpen(false);
  }, []);

  const api = useMemo(() => ({ start, open }), [start, open]);
  return (
    <TourContext.Provider value={api}>
      {children}
      <BoardTour open={open} onClose={onClose} />
    </TourContext.Provider>
  );
}
