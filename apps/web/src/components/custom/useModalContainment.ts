import { useEffect, useRef, type FocusEvent, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import { isolateKey } from "./isolateKey";

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const focusables = (root: HTMLElement | null) => Array.from(root?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);

/**
 * Keyboard and focus containment for an in-page modal (the panel must have tabIndex={-1}).
 * No key reaches the canvas while it is open, so Delete, Ctrl+Z and Escape cannot act on
 * the board behind it; Escape calls `onClose` and Tab cycles inside the panel. Spread the
 * returned handlers on the modal's backdrop. `active` is false while it animates out.
 */
export function useModalContainment(panelRef: RefObject<HTMLElement | null>, onClose: () => void, active = true) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Safety net for keys whose target is outside the panel (focus fell to <body>): a window
  // capture listener runs before every other listener, so it swallows the key whatever the
  // target and still honours Escape and Tab.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const panel = panelRef.current;
      if (!panel || (e.target instanceof Node && panel.contains(e.target))) return;
      e.stopImmediatePropagation();
      if (e.type !== "keydown") return;
      e.preventDefault();
      if (e.key === "Escape") onCloseRef.current();
      else if (e.key === "Tab") {
        const items = focusables(panel);
        (e.shiftKey ? items[items.length - 1] : items[0])?.focus();
      } else panel.focus({ preventScroll: true });
    };
    // Focus moved outside the panel some other way: bring it back.
    const onFocusIn = (e: globalThis.FocusEvent) => {
      const panel = panelRef.current;
      if (panel && e.target instanceof Node && !panel.contains(e.target)) panel.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [active, panelRef]);

  // Keys whose target is inside the panel: React handlers inside run first (e.g. an inline
  // text input's Escape cancels only the text), then this isolates the key from the canvas.
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    isolateKey(e);
    if (e.key === "Escape") {
      e.preventDefault();
      onCloseRef.current();
    } else if (e.key === "Tab") {
      const items = focusables(panelRef.current);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  // Clicking a non-focusable part of the modal (backdrop, heading, text) keeps focus in the panel.
  const onMouseDown = (e: MouseEvent<HTMLElement>) => {
    if (e.target instanceof Element && !e.target.closest(`${FOCUSABLE}, label`)) {
      e.preventDefault();
      panelRef.current?.focus({ preventScroll: true });
    }
  };

  // Focus dropped to <body> (e.g. the focused button disabled itself): park it on the panel.
  const onBlurCapture = (e: FocusEvent<HTMLElement>) => {
    if (e.relatedTarget !== null) return;
    queueMicrotask(() => {
      const panel = panelRef.current;
      if (panel?.isConnected && (document.activeElement === document.body || document.activeElement === null)) {
        panel.focus({ preventScroll: true });
      }
    });
  };

  return { onKeyDown, onKeyUp: isolateKey, onMouseDown, onBlurCapture };
}
