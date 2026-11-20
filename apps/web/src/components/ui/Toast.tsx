"use client";

import { useEffect } from "react";

export type ToastMessage = { id: number; kind: "success" | "error"; text: string };

const DISMISS_MS = 4000;

/** Minimal live-region toast; auto-dismisses. A new `id` restarts the timer. */
export function Toast({ toast, onDismiss }: { toast: ToastMessage | null; onDismiss: () => void }) {
  const id = toast?.id;
  useEffect(() => {
    if (id === undefined) return;
    const t = setTimeout(onDismiss, DISMISS_MS);
    return () => clearTimeout(t);
  }, [id, onDismiss]);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
      {toast && (
        <div
          key={toast.id}
          data-testid="toast"
          data-kind={toast.kind}
          role="status"
          aria-live="polite"
          className={`wl-toast pointer-events-auto max-w-xl rounded-lg border px-3.5 py-2.5 text-[13px] shadow-md ${
            toast.kind === "error"
              ? "border-danger bg-surface text-danger"
              : "border-border-strong bg-surface text-foreground"
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
