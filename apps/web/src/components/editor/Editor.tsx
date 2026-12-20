"use client";

import { ReactFlowProvider } from "@xyflow/react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Canvas } from "../canvas/Canvas";
import { CritiquePanel } from "../critique/CritiquePanel";
import { SettingsDialog } from "../critique/SettingsDialog";
import { useReconciler } from "../critique/useReconciler";
import { CustomComponentDialog } from "../custom/CustomComponentDialog";
import { Inspector } from "../inspector/Inspector";
import { Palette } from "../palette/Palette";
import { PaletteDragProvider, usePaletteDrag } from "../palette/useDnD";
import { TourProvider } from "../tour/TourContext";
import { TopBarActions } from "../topbar/TopBar";
import { useBoard } from "./BoardContext";
import { WakingBanner } from "./WakingBanner";

function Logo() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden className="flex-none text-brand">
      <circle cx="5" cy="6" r="2.5" fill="currentColor" />
      <circle cx="19" cy="6" r="2.5" fill="currentColor" opacity="0.55" />
      <circle cx="12" cy="18" r="2.5" fill="currentColor" opacity="0.8" />
      <path d="M5 6 C 5 13, 12 11, 12 18 M19 6 C 19 13, 12 11, 12 18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName);
}

/** Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z or Ctrl+Y redo; left alone while typing and during a palette drag. */
function useUndoShortcuts() {
  const { undo } = useBoard();
  const paletteDrag = usePaletteDrag();
  useEffect(() => {
    if (!undo) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || isTypingTarget(e.target)) return;
      const k = e.key.toLowerCase();
      const action = k === "z" && !e.shiftKey ? "undo" : k === "z" || (k === "y" && !e.shiftKey) ? "redo" : null;
      if (!action) return;
      e.preventDefault();
      // Mid-drag the board must not change under the ghost: the key is swallowed.
      if (paletteDrag.isActive()) return;
      if (action === "undo") undo.undo();
      else undo.redo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, paletteDrag]);
}

function TopBarFrame({ children }: { children?: ReactNode }) {
  return (
    <header
      data-testid="top-bar"
      className="flex h-14 flex-none items-center gap-3 border-b border-border bg-surface px-4"
    >
      <Logo />
      <h1 className="text-xl leading-none font-semibold tracking-tight">Whiplash</h1>
      <span className="hidden border-l border-border pl-3 text-[13px] text-muted 2xl:inline">
        System architecture canvas
      </span>
      <div className="ml-auto flex items-center gap-2">{children}</div>
    </header>
  );
}

/** The shell before the board doc exists: top bar plus an empty canvas area (no spinner). */
export function EditorSkeleton() {
  return (
    <div data-testid="editor-skeleton" className="flex h-full min-h-0 flex-1 flex-col bg-background text-foreground">
      <TopBarFrame />
      <div className="min-h-0 flex-1 bg-[var(--canvas)]" />
    </div>
  );
}

/** Which custom-component dialog is open (per-user UI state): a new def, or the def being edited. */
type CustomDialogTarget = { defId: string | null } | null;

function Shell() {
  useUndoShortcuts();
  const { runNow } = useReconciler();
  const panelScroll = useRef<HTMLDivElement>(null);
  const reconcileNow = useCallback(() => void runNow(), [runNow]);
  const runCritique = useCallback(() => {
    runNow();
    panelScroll.current?.scrollTo({ top: 0 });
  }, [runNow]);
  const [customDialog, setCustomDialog] = useState<CustomDialogTarget>(null);
  const openNewCustom = useCallback(() => setCustomDialog({ defId: null }), []);
  const editCustom = useCallback((defId: string) => setCustomDialog({ defId }), []);
  const closeCustom = useCallback(() => setCustomDialog(null), []);
  // Per-user UI state: the critic settings dialog and the last run's live-region text.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const openSettings = useCallback(() => setSettingsOpen(true), []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const [announcement, setAnnouncement] = useState("");
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-background text-foreground">
      {/* Per-browser first-visit tour; its fixed overlay renders here, above the dialogs below. */}
      <TourProvider>
        <TopBarFrame>
          <TopBarActions
            onNewCustom={openNewCustom}
            onRunCritique={runCritique}
            onAnnounce={setAnnouncement}
            onOpenSettings={openSettings}
          />
        </TopBarFrame>
        <div className="flex min-h-0 flex-1">
          <Palette onNewCustom={openNewCustom} onEditDef={editCustom} />
          <main className="relative min-w-0 flex-1">
            <Canvas />
            <WakingBanner />
          </main>
          <aside className="flex h-full w-72 flex-none flex-col border-l border-border bg-surface">
            <section data-testid="inspector" data-tour="inspector" aria-label="Inspector" className="max-h-[50%] flex-none overflow-y-auto">
              <Inspector onEditDef={editCustom} />
            </section>
            <CritiquePanel ref={panelScroll} onReconcile={reconcileNow} announcement={announcement} />
          </aside>
        </div>
        <CustomComponentDialog open={customDialog !== null} defId={customDialog?.defId ?? null} onClose={closeCustom} />
        <SettingsDialog open={settingsOpen} onClose={closeSettings} />
      </TourProvider>
    </div>
  );
}

/** App shell: top bar, left palette, canvas, right inspector over the critique panel. Must be inside <BoardProvider>. */
export function Editor() {
  return (
    <ReactFlowProvider>
      <PaletteDragProvider>
        <Shell />
      </PaletteDragProvider>
    </ReactFlowProvider>
  );
}
