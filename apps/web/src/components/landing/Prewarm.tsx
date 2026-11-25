"use client";

import { useEffect } from "react";
import { healthUrlFor } from "../../sync/prewarm";

/**
 * Fire-and-forget wake-up for a ws-server that sleeps when idle, sent once on
 * load so it is waking while the visitor reads the page. Renders nothing.
 */
export function Prewarm({ wsUrl }: { wsUrl: string }) {
  useEffect(() => {
    fetch(healthUrlFor(wsUrl), { mode: "no-cors" }).catch(() => {});
  }, [wsUrl]);
  return null;
}
