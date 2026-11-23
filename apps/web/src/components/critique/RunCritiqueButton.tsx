"use client";

import { ScanSearch } from "lucide-react";
import { readIssues } from "../../doc/critiques";
import { useBoard } from "../editor/BoardContext";

type Props = {
  /** Reconciles the live rules immediately (no debounce) and scrolls the panel to the top. */
  onRun: () => void;
  onToast: (kind: "success" | "error", text: string) => void;
  className: string;
};

/**
 * Design §4.4 Run critique. Until AI providers land it always runs in rules-only mode, which never
 * touches the network: reconcile now, then report the open count.
 */
export function RunCritiqueButton({ onRun, onToast, className }: Props) {
  const { doc } = useBoard();
  const onClick = () => {
    onRun();
    let n = 0;
    for (const i of readIssues(doc).values()) if (i.status === "open") n++;
    onToast("success", `Rules checked: ${n} open issue${n === 1 ? "" : "s"}`);
  };
  return (
    <button type="button" data-testid="run-critique" className={className} onClick={onClick} title="Check the board for design issues">
      <ScanSearch size={15} aria-hidden />
      Run critique
    </button>
  );
}
