"use client";

import { useEffect, useState } from "react";
import { useConnectionStatus } from "../../sync/useBoardDoc";

/**
 * How long the status must stay `waking` before the banner shows, so an
 * already-awake server (one connect round-trip) never flashes it. The pill
 * reads "Waking the server…" right away.
 */
export const WAKING_BANNER_DELAY_MS = 1_500;

function DelayedBanner() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), WAKING_BANNER_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!shown) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center px-4">
      <p
        data-testid="waking-banner"
        className="rounded-md border border-border bg-surface px-3 py-1.5 text-[13px] font-medium text-muted shadow-sm"
      >
        Waking the server — this can take up to a minute
      </p>
    </div>
  );
}

/**
 * A non-blocking notice over the canvas while a sleeping server wakes up: the
 * board stays fully usable, and edits merge once the connection opens. Each
 * waking spell starts its own delay (the inner component remounts).
 */
export function WakingBanner() {
  return useConnectionStatus() === "waking" ? <DelayedBanner /> : null;
}
