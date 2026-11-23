"use client";

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { Toast, type ToastMessage } from "./Toast";

export type ShowToast = (kind: ToastMessage["kind"], text: string) => void;

const ToastContext = createContext<ShowToast | null>(null);

/**
 * The editor's one toast host: the top bar, Run critique, the critique panel and the settings
 * dialog all show through it, so a new toast replaces the last instead of stacking on it.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const nextId = useRef(0);
  const show = useCallback<ShowToast>((kind, text) => setToast({ id: ++nextId.current, kind, text }), []);
  const dismiss = useCallback(() => setToast(null), []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <Toast toast={toast} onDismiss={dismiss} />
    </ToastContext.Provider>
  );
}

export function useToast(): ShowToast {
  const show = useContext(ToastContext);
  if (!show) throw new Error("useToast must be used inside <ToastProvider>");
  return show;
}
