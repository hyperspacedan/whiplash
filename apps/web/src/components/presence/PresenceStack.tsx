"use client";

import { useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import type { Peer } from "../../presence/awarenessState";
import { NAME_MAX } from "../../presence/identity";
import { usePresence } from "../../presence/usePresence";
import { isolateKey } from "../custom/isolateKey";

/** Peer avatars shown before the rest collapse into a "+N" chip. */
export const MAX_AVATARS = 5;

/** Up to two initials: the first letter of the first two words. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return words
    .slice(0, 2)
    .map((w) => Array.from(w)[0]?.toLocaleUpperCase() ?? "")
    .join("");
}

const AVATAR =
  "inline-flex size-7 flex-none select-none items-center justify-center rounded-full text-[11px] font-semibold text-white ring-2 ring-surface";

function PeerAvatar({ peer }: { peer: Peer }) {
  return (
    <span
      data-testid={`presence-avatar-${peer.clientId}`}
      role="img"
      aria-label={peer.name}
      title={peer.name}
      className={AVATAR}
      style={{ background: peer.color }}
    >
      {initials(peer.name)}
    </span>
  );
}

/** Inline rename field: Enter commits; Escape and blur cancel. Keys never reach the canvas. */
function NameInput({
  initial,
  onCommit,
  onEscape,
  onCancel,
}: {
  initial: string;
  onCommit: (name: string) => void;
  onEscape: () => void;
  onCancel: () => void;
}) {
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    isolateKey(e); // Delete/Backspace must not delete the selected nodes
    if (e.key === "Enter") {
      e.preventDefault();
      onCommit(e.currentTarget.value);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onEscape();
    }
  };
  return (
    <input
      data-testid="presence-name-input"
      aria-label="Your display name"
      defaultValue={initial}
      maxLength={NAME_MAX}
      autoFocus
      onFocus={(e: FocusEvent<HTMLInputElement>) => e.currentTarget.select()}
      onKeyDown={onKeyDown}
      onKeyUp={isolateKey}
      onBlur={onCancel}
      className="h-8 w-40 rounded-md border border-border bg-surface px-2 text-[13px] text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand"
    />
  );
}

/** Your avatar (click to rename) followed by everyone else in the room. */
export function PresenceStack() {
  const { self, peers, setName } = usePresence();
  const [editing, setEditing] = useState(false);
  const selfRef = useRef<HTMLButtonElement>(null);
  if (!self) return null;

  const commit = (name: string) => {
    setName(name);
    setEditing(false);
    selfRef.current?.focus();
  };
  // Escape returns focus to your avatar (the field it replaces is going away); blur leaves focus where it went.
  const escape = () => {
    setEditing(false);
    selfRef.current?.focus();
  };
  const cancel = () => setEditing(false);

  return (
    <div data-testid="presence" data-tour="presence" className="flex items-center gap-2">
      {peers.length > 0 && (
        <div role="group" aria-label="Also here" className="flex items-center -space-x-1.5">
          {peers.slice(0, MAX_AVATARS).map((p) => (
            <PeerAvatar key={p.clientId} peer={p} />
          ))}
          {peers.length > MAX_AVATARS && (
            <span
              data-testid="presence-overflow"
              title={peers
                .slice(MAX_AVATARS)
                .map((p) => p.name)
                .join(", ")}
              className="inline-flex size-7 flex-none select-none items-center justify-center rounded-full bg-surface-2 text-[11px] font-semibold text-foreground ring-2 ring-surface"
            >
              +{peers.length - MAX_AVATARS}
            </span>
          )}
        </div>
      )}
      {editing && <NameInput initial={self.name} onCommit={commit} onEscape={escape} onCancel={cancel} />}
      <button
        ref={selfRef}
        type="button"
        data-testid="presence-self"
        title={`${self.name} (you) — click to rename`}
        aria-label={`You: ${self.name}. Rename`}
        aria-expanded={editing}
        // While editing, keep focus in the field so this click toggles it closed (not blur-then-reopen).
        onPointerDown={(e) => editing && e.preventDefault()}
        onClick={() => setEditing((v) => !v)}
        className={`${AVATAR} cursor-pointer outline-offset-2 hover:brightness-110 focus-visible:outline-2 focus-visible:outline-brand`}
        style={{ background: self.color }}
      >
        {initials(self.name)}
      </button>
    </div>
  );
}
