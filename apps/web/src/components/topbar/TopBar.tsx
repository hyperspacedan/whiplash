"use client";

import { CircleHelp, Download, Link2, Plus, Redo2, Settings, Undo2, Upload } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import type * as Y from "yjs";
import { docToTopology, loadTopology } from "../../doc/topology";
import { GROUP_KIND, NOTE_KIND } from "../../domain/topology";
import { downloadJson } from "../../lib/download";
import { readTopologyFile } from "../../lib/readTopologyFile";
import type { ConnectionStatus } from "../../sync/connectionStatus";
import { useConnectionStatus } from "../../sync/useBoardDoc";
import { RunCritiqueButton } from "../critique/RunCritiqueButton";
import { PresenceStack } from "../presence/PresenceStack";
import { usePresence } from "../../presence/usePresence";
import type { Topology } from "../../domain/topology";
import { useToast } from "../ui/ToastContext";
import { ImportConfirm } from "./ImportConfirm";
import { importConfirmText } from "./importConfirm";
import { useBoard } from "../editor/BoardContext";
import { useTour } from "../tour/TourContext";

const BTN =
  "inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-surface px-2.5 text-[13px] font-medium text-foreground transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-surface";

const pad = (n: number) => String(n).padStart(2, "0");
export function exportFilename(d = new Date()): string {
  return `whiplash-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
}

/** Undo/redo availability, mirrored from the UndoManager's stack events (UI state only). */
function useUndoAvailability(undo: Y.UndoManager | null) {
  const [avail, setAvail] = useState({ canUndo: false, canRedo: false });
  useEffect(() => {
    if (!undo) return;
    const sync = () => setAvail({ canUndo: undo.canUndo(), canRedo: undo.canRedo() });
    sync();
    undo.on("stack-item-added", sync);
    undo.on("stack-item-popped", sync);
    undo.on("stack-cleared", sync);
    return () => {
      undo.off("stack-item-added", sync);
      undo.off("stack-item-popped", sync);
      undo.off("stack-cleared", sync);
    };
  }, [undo]);
  return undo ? avail : { canUndo: false, canRedo: false };
}

const CONNECTION: Record<ConnectionStatus, { label: string; dot: string }> = {
  connected: { label: "Live", dot: "var(--draw-green)" },
  connecting: { label: "Connecting…", dot: "var(--draw-amber)" },
  offline: { label: "Offline", dot: "var(--danger)" },
  waking: { label: "Waking the server…", dot: "var(--draw-amber)" },
};

export function ConnectionPill() {
  const status = useConnectionStatus();
  const { label, dot } = CONNECTION[status];
  return (
    <span
      data-testid="topbar-connection"
      data-tour="connection"
      data-status={status}
      role="status"
      title="Connection to the collaboration server"
      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border px-2.5 text-[13px] font-medium text-muted"
    >
      <span
        aria-hidden
        data-testid="topbar-connection-dot"
        className="size-2 flex-none rounded-full"
        style={{ background: dot }}
      />
      {/* A bare "Live" means little to a screen reader announcing a status change. */}
      <span className="sr-only">Sync status: </span>
      <span data-testid="topbar-connection-label">{label}</span>
    </span>
  );
}

type ActionsProps = {
  onNewCustom: () => void;
  onRunCritique: () => void;
  onAnnounce: (text: string) => void;
  onOpenSettings: () => void;
};

export function TopBarActions({ onNewCustom, onRunCritique, onAnnounce, onOpenSettings }: ActionsProps) {
  const { doc, undo, endGesture } = useBoard();
  const { canUndo, canRedo } = useUndoAvailability(undo);
  const fileRef = useRef<HTMLInputElement>(null);
  const importBtnRef = useRef<HTMLButtonElement>(null);
  const show = useToast();
  const { peers } = usePresence();
  const { start: startTour } = useTour();
  // A parsed file waiting on the confirm, with the head-count the user was shown (UI state, not diagram state).
  const [pending, setPending] = useState<{ topology: Topology; others: number } | null>(null);

  const applyImport = (topology: Topology) => {
    endGesture();
    loadTopology(doc, topology);
    endGesture();
    const n = topology.nodes.filter((x) => x.kind !== NOTE_KIND && x.kind !== GROUP_KIND).length;
    show("success", `Imported ${n} component${n === 1 ? "" : "s"}`);
  };

  const onImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    input.value = ""; // allow re-importing the same file
    if (!file) return;
    const r = await readTopologyFile(file);
    if (!r.ok) {
      show("error", r.error);
      return;
    }
    if (importConfirmText(peers.length) !== null) {
      setPending({ topology: r.topology, others: peers.length });
      return;
    }
    applyImport(r.topology);
  };

  const onShare = () => {
    // `navigator.clipboard` is undefined outside secure contexts (e.g. plain http on a LAN IP).
    const copied = navigator.clipboard?.writeText(location.href) ?? Promise.reject(new Error("no clipboard"));
    copied.then(
      () => show("success", "Link copied"),
      () => show("error", "Couldn't copy the link"),
    );
  };

  return (
    <>
      <PresenceStack />
      <ConnectionPill />
      <button type="button" data-testid="topbar-share" data-tour="share" className={BTN} onClick={onShare} title="Copy a link to this board">
        <Link2 size={15} aria-hidden />
        Share
      </button>
      <span className="mx-1 h-5 w-px bg-border" aria-hidden />
      <RunCritiqueButton onRun={onRunCritique} onAnnounce={onAnnounce} className={BTN} />
      <button
        type="button"
        data-testid="critic-settings-open"
        data-tour="settings"
        className={`${BTN} px-2`}
        onClick={onOpenSettings}
        aria-haspopup="dialog"
        aria-label="Critic settings"
        title="Critic settings"
      >
        <Settings size={15} aria-hidden />
      </button>
      <button
        type="button"
        data-testid="topbar-tour"
        className={`${BTN} px-2`}
        onClick={startTour}
        aria-label="Take the tour"
        title="Take the tour"
      >
        <CircleHelp size={15} aria-hidden />
      </button>
      <span className="mx-1 h-5 w-px bg-border" aria-hidden />
      <button type="button" data-testid="topbar-custom" data-tour="custom-button" className={BTN} onClick={onNewCustom} aria-haspopup="dialog">
        <Plus size={15} aria-hidden />
        Custom component
      </button>
      <span className="mx-1 h-5 w-px bg-border" aria-hidden />
      <button type="button" data-testid="topbar-undo" className={BTN} disabled={!canUndo} onClick={() => undo?.undo()} aria-label="Undo" title="Undo (Ctrl+Z)">
        <Undo2 size={15} aria-hidden />
        <span className="hidden md:inline">Undo</span>
      </button>
      <button type="button" data-testid="topbar-redo" className={BTN} disabled={!canRedo} onClick={() => undo?.redo()} aria-label="Redo" title="Redo (Ctrl+Shift+Z)">
        <Redo2 size={15} aria-hidden />
        <span className="hidden md:inline">Redo</span>
      </button>
      <span className="mx-1 h-5 w-px bg-border" aria-hidden />
      <button ref={importBtnRef} type="button" data-testid="topbar-import" className={BTN} onClick={() => fileRef.current?.click()}>
        <Upload size={15} aria-hidden />
        Import JSON
      </button>
      <button type="button" data-testid="topbar-export" className={BTN} onClick={() => downloadJson(exportFilename(), docToTopology(doc))}>
        <Download size={15} aria-hidden />
        Export JSON
      </button>
      <input ref={fileRef} data-testid="topbar-import-input" type="file" accept="application/json,.json" className="hidden" onChange={onImport} />
      <ImportConfirm
        text={pending ? importConfirmText(pending.others) : null}
        returnFocusRef={importBtnRef}
        onCancel={() => setPending(null)}
        onImport={() => {
          if (pending) applyImport(pending.topology);
          setPending(null);
        }}
      />
    </>
  );
}
