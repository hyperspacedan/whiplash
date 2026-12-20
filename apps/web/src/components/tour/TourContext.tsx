"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { localStorageOrNull } from "../../critic/settings";
import { hasSeenTour, markTourSeen } from "../../tour/storage";
import { BoardTour } from "./BoardTour";

/** First-visit tour waits this long after the board mounts, so the layout has settled. */
export const TOUR_AUTO_START_MS = 600;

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
    autoTimer.current = setTimeout(() => {
      autoTimer.current = null;
      // Re-check: the tour may have been seen (e.g. via ?) while waiting.
      if (!hasSeenTour(localStorageOrNull())) setOpen(true);
    }, TOUR_AUTO_START_MS);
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
