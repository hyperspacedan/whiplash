"use client";

import { useConnectionStatus } from "../../sync/useBoardDoc";

/**
 * A non-blocking notice over the canvas while a sleeping server wakes up: the
 * board stays fully usable, and edits merge once the connection opens.
 */
export function WakingBanner() {
  if (useConnectionStatus() !== "waking") return null;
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
