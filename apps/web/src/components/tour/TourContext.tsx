"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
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
  const start = useCallback(() => setOpen(true), []);

  useEffect(() => {
    if (!autoStart || hasSeenTour(localStorageOrNull())) return;
    const t = setTimeout(start, TOUR_AUTO_START_MS);
    return () => clearTimeout(t);
  }, [autoStart, start]);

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
