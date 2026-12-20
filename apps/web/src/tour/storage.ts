export const TOUR_STORAGE_KEY = "whiplash:tour";
export const TOUR_DONE_VALUE = "done-v1";

export function hasSeenTour(storage: Storage | null): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(TOUR_STORAGE_KEY) === TOUR_DONE_VALUE;
  } catch {
    return false;
  }
}

export function markTourSeen(storage: Storage | null): void {
  if (!storage) return;
  try {
    storage.setItem(TOUR_STORAGE_KEY, TOUR_DONE_VALUE);
  } catch {
    // Blocked storage: the tour may reappear next visit.
  }
}
