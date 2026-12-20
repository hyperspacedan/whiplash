"use client";

import { LoaderCircle, ScanSearch } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { runFromBrowser } from "../../critic/browserRun";
import { useCriticConfig } from "../../critic/CriticConfigContext";
import { criticErrorText } from "../../critic/errorText";
import { loadCriticSettings, localStorageOrNull } from "../../critic/settings";
import { applyAiRun, readIssues } from "../../doc/critiques";
import { docToTopology } from "../../doc/topology";
import type { IssueAuthor } from "../../domain/critique/issues";
import { IdentitySchema } from "../../presence/identity";
import { useBoard } from "../editor/BoardContext";
import { useToast } from "../ui/ToastContext";

type Props = {
  /** Reconciles the live rules immediately (no debounce) and scrolls the panel to the top. */
  onRun: () => void;
  /** Announces the run's outcome in the critique panel's live region. */
  onAnnounce: (text: string) => void;
  className: string;
};

const FALLBACK_AUTHOR: IssueAuthor = { name: "You", color: "#64748b" };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function openFingerprints(issues: ReturnType<typeof readIssues>): Set<string> {
  const out = new Set<string>();
  for (const [fp, i] of issues) if (i.status === "open") out.add(fp);
  return out;
}

/**
 * Design §4.4 Run critique: build the topology, run it where the settings say (rules locally, a
 * localhost model from the browser, everything else through `/api/critique`), upsert the AI's
 * issues, then reconcile the rules. While a run is in flight the button shows a spinner and
 * `aria-busy`, and further clicks are ignored.
 */
export function RunCritiqueButton({ onRun, onAnnounce, className }: Props) {
  const { doc, awareness, endGesture } = useBoard();
  const { serverDefault } = useCriticConfig();
  const toast = useToast();
  // Per-user UI state: whether this tab has a run in flight.
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  const onClick = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    // Empty the live region now (committed before the run goes on), so the same outcome as last
    // time ("0 new issues") is still a change, and is announced again.
    flushSync(() => onAnnounce(""));
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      const settings = loadCriticSettings(localStorageOrNull(), serverDefault);
      const before = openFingerprints(readIssues(doc));
      const result = await runFromBrowser(docToTopology(doc), settings, {
        fetch: window.fetch.bind(window),
        signal: ctrl.signal,
      });
      if (ctrl.signal.aborted) return;
      if (result.provider !== "rules") {
        // Only the AI's own findings: a rule-only candidate must not gain the AI badge.
        const ai = result.issues.filter((i) => i.sources.includes("ai"));
        const self = IdentitySchema.safeParse(awareness?.getLocalState()?.user);
        applyAiRun(doc, ai, self.success ? self.data : FALLBACK_AUTHOR);
      }
      onRun();
      endGesture();

      const open = openFingerprints(readIssues(doc));
      const fresh = [...open].filter((fp) => !before.has(fp)).length;
      const count = plural(open.size, "open issue");
      if (result.provider === "rules") {
        const hint = settings.provider === "server" ? ". Add an AI provider in Settings for design review" : "";
        toast("success", `Rules checked: ${count}${hint}`);
      } else {
        toast("success", `Reviewed by ${result.model ?? result.provider}: ${count}`);
      }
      onAnnounce(plural(fresh, "new issue"));
    } catch (e) {
      if (ctrl.signal.aborted) return;
      toast("error", criticErrorText(e, window.location.origin));
    } finally {
      if (abort.current === ctrl) abort.current = null;
      running.current = false;
      if (!ctrl.signal.aborted) setBusy(false);
    }
  };

  return (
    <button
      type="button"
      data-testid="run-critique"
      data-tour="run-critique"
      className={className}
      onClick={onClick}
      aria-busy={busy}
      title="Check the board for design issues"
    >
      {busy ? (
        <LoaderCircle data-testid="run-critique-spinner" size={15} aria-hidden className="animate-spin motion-reduce:animate-none" />
      ) : (
        <ScanSearch size={15} aria-hidden />
      )}
      Run critique
    </button>
  );
}
