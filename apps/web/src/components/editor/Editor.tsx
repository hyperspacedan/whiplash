"use client";

import { ReactFlowProvider } from "@xyflow/react";
import type { ReactNode } from "react";
import { Canvas } from "../canvas/Canvas";
import { Palette } from "../palette/Palette";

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

/**
 * App shell: top bar (with an actions slot), left palette, canvas, and an
 * optional right inspector slot. Must be rendered inside <BoardProvider>.
 */
export function Editor({ topBarActions, inspector }: { topBarActions?: ReactNode; inspector?: ReactNode }) {
  return (
    <ReactFlowProvider>
      <div className="flex h-full min-h-0 flex-1 flex-col bg-background text-foreground">
        <header
          data-testid="top-bar"
          className="flex h-14 flex-none items-center gap-3 border-b border-border bg-surface px-4"
        >
          <Logo />
          <h1 className="text-xl leading-none font-semibold tracking-tight">Whiplash</h1>
          <span className="hidden border-l border-border pl-3 text-[13px] text-muted sm:inline">
            System architecture canvas
          </span>
          <div className="ml-auto flex items-center gap-2">{topBarActions}</div>
        </header>
        <div className="flex min-h-0 flex-1">
          <Palette />
          <main className="relative min-w-0 flex-1">
            <Canvas />
          </main>
          {inspector ? (
            <aside
              data-testid="inspector"
              aria-label="Inspector"
              className="h-full w-72 flex-none overflow-y-auto border-l border-border bg-surface"
            >
              {inspector}
            </aside>
          ) : null}
        </div>
      </div>
    </ReactFlowProvider>
  );
}
