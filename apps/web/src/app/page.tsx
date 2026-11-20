"use client";

import { useState } from "react";
import * as Y from "yjs";
import { BoardProvider } from "../components/editor/BoardContext";
import { Editor } from "../components/editor/Editor";

export default function Home() {
  // One local doc per mount (Phase 2 swaps this for a synced `useBoardDoc`).
  // The state holds the Y.Doc container itself; nodes/edges live inside it.
  const [doc] = useState(() => new Y.Doc());
  return (
    <BoardProvider doc={doc}>
      <Editor />
    </BoardProvider>
  );
}
