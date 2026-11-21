"use client";

import { ViewportPortal, useStore, type ReactFlowState } from "@xyflow/react";
import type { Peer } from "../../presence/awarenessState";
import { usePresence } from "../../presence/usePresence";

const zoomOf = (s: ReactFlowState) => s.transform[2];

function RemoteCursor({ peer, x, y, scale }: { peer: Peer; x: number; y: number; scale: number }) {
  return (
    <div
      data-testid={`remote-cursor-${peer.clientId}`}
      className="wl-remote-cursor"
      style={{ transform: `translate(${x}px, ${y}px)` }}
      aria-hidden
    >
      {/* Counter-scaled so the arrow and tag keep a constant on-screen size at any zoom. */}
      <div style={{ transform: `scale(${scale})`, transformOrigin: "0 0" }}>
        <svg width="16" height="18" viewBox="0 0 16 18" className="block">
          <path d="M1 1 L1 15.5 L5 12 L8 17.5 L10.5 16.3 L7.6 10.8 L13 10.5 Z" fill={peer.color} stroke="white" strokeWidth="1.2" strokeLinejoin="round" />
        </svg>
        <span className="wl-remote-cursor-tag" style={{ background: peer.color }}>
          {peer.name}
        </span>
      </div>
    </div>
  );
}

/** Other people's pointers, rendered in flow coordinates (they follow pan and zoom). */
export function RemoteCursors() {
  const { peers } = usePresence();
  const zoom = useStore(zoomOf);
  const scale = zoom > 0 ? 1 / zoom : 1;
  return (
    <ViewportPortal>
      {peers.map((p) =>
        p.cursor ? <RemoteCursor key={p.clientId} peer={p} x={p.cursor.x} y={p.cursor.y} scale={scale} /> : null,
      )}
    </ViewportPortal>
  );
}
