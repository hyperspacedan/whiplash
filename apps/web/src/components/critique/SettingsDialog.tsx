"use client";

import { Eye, EyeOff, LoaderCircle, X } from "lucide-react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { testFromBrowser } from "../../critic/browserRun";
import { useCriticConfig } from "../../critic/CriticConfigContext";
import { criticErrorText } from "../../critic/errorText";
import {
  PRESETS,
  isLocalBaseUrl,
  loadCriticSettings,
  localStorageOrNull,
  saveCriticSettings,
  validateCriticSettings,
  type CriticProviderChoice,
  type CriticSettings,
  type PresetId,
} from "../../critic/settings";
import { useModalContainment } from "../custom/useModalContainment";
import { useToast } from "../ui/ToastContext";

const FIELD =
  "h-8 w-full rounded-md border border-border bg-background px-2.5 text-[13px] text-foreground placeholder:text-subtle focus:border-brand focus:ring-2 focus:ring-brand-soft focus:outline-none";
const LABEL = "text-[12px] font-medium text-muted";
const BTN =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-[13px] font-medium text-foreground transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-40";
const PRIMARY =
  "inline-flex h-8 items-center gap-1.5 rounded-md bg-brand px-3 text-[13px] font-medium text-white transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand dark:text-[#0e0e10]";
const CHIP =
  "inline-flex h-6 items-center rounded-full border border-border px-2.5 text-[12px] font-medium text-muted transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand aria-pressed:border-brand aria-pressed:text-foreground";

const PROVIDER_LABEL: Record<CriticProviderChoice, string> = {
  rules: "Rules only",
  server: "Server default",
  anthropic: "Anthropic",
  openai: "OpenAI-compatible",
};
const PROVIDER_HINT: Record<CriticProviderChoice, string> = {
  rules: "Only the built-in design rules run. Nothing leaves this browser.",
  server: "Uses the provider this site is configured with. No key needed.",
  anthropic: "Your key calls Anthropic through this site's server, for that one request only.",
  openai: "Any OpenAI-compatible API. A localhost URL (such as Ollama) is called straight from this browser.",
};
const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-5";

type TestState = { kind: "idle" } | { kind: "running" } | { kind: "ok" | "error"; text: string };

type Props = { open: boolean; onClose: () => void };

/**
 * Design §4.8 critic settings: provider, base URL with presets, model, API key, Test connection.
 * The draft is local dialog state; Save writes it to this browser's localStorage only. The key is
 * never written to the doc, awareness or a URL.
 */
export function SettingsDialog({ open, onClose }: Props) {
  return <AnimatePresence>{open && <DialogBody onClose={onClose} />}</AnimatePresence>;
}

function DialogBody({ onClose }: { onClose: () => void }) {
  const { serverDefault } = useCriticConfig();
  const toast = useToast();
  const reduce = useReducedMotion();
  const isPresent = useIsPresent();
  const id = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  // Local dialog UI state: the unsaved draft (personal settings, never diagram state).
  const [draft, setDraft] = useState<CriticSettings>(() => loadCriticSettings(localStorageOrNull(), serverDefault));
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [test, setTest] = useState<TestState>({ kind: "idle" });
  const testAbort = useRef<AbortController | null>(null);

  const update = (patch: Partial<CriticSettings>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setError(null);
    setTest({ kind: "idle" });
  };

  // Initial focus on the panel; on unmount (after the exit animation) focus returns to the opener.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.focus({ preventScroll: true });
    return () => {
      testAbort.current?.abort();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  const save = (e: FormEvent) => {
    e.preventDefault();
    const problem = validateCriticSettings(draft);
    if (problem) {
      setError(problem);
      return;
    }
    saveCriticSettings(localStorageOrNull(), draft);
    toast("success", "Critic settings saved");
    onClose();
  };

  const runTest = async () => {
    const problem = validateCriticSettings(draft);
    if (problem) {
      setError(problem);
      return;
    }
    testAbort.current?.abort();
    const ctrl = new AbortController();
    testAbort.current = ctrl;
    setTest({ kind: "running" });
    try {
      const r = await testFromBrowser(draft, { fetch: window.fetch.bind(window), signal: ctrl.signal });
      if (ctrl.signal.aborted) return;
      const text =
        r.provider === "rules"
          ? "Connected: rules only (no AI provider configured)"
          : `Connected: ${r.provider}${r.model ? ` · ${r.model}` : ""}`;
      setTest({ kind: "ok", text });
    } catch (err) {
      if (ctrl.signal.aborted) return;
      setTest({ kind: "error", text: criticErrorText(err, window.location.origin) });
    }
  };

  const modal = useModalContainment(panelRef, onClose, isPresent);
  const providers: CriticProviderChoice[] = serverDefault
    ? ["rules", "server", "anthropic", "openai"]
    : ["rules", "anthropic", "openai"];
  const local = draft.provider === "openai" && isLocalBaseUrl(draft.baseUrl.trim());
  const showKeyField = draft.provider === "anthropic" || (draft.provider === "openai" && !local);
  const activePreset = (Object.keys(PRESETS) as PresetId[]).find((p) => PRESETS[p].baseUrl === draft.baseUrl.trim());
  const rise = reduce ? 0 : 4;

  return (
    <motion.div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/40"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15, ease: "easeOut" }}
      inert={!isPresent}
      {...modal}
    >
      <div className="flex min-h-full items-center justify-center p-4">
        <motion.div
          ref={panelRef}
          data-testid="settings-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${id}-heading`}
          tabIndex={-1}
          className="w-full max-w-[520px] rounded-xl border border-border bg-surface text-foreground shadow-[var(--shadow-md)] outline-none"
          initial={{ opacity: 0, y: rise }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: rise }}
          transition={{ duration: 0.15, ease: "easeOut" }}
        >
          <form onSubmit={save} noValidate>
            <header className="flex items-center justify-between border-b border-border px-5 py-3.5">
              <h2 id={`${id}-heading`} className="text-[15px] font-semibold tracking-tight">
                Critic settings
              </h2>
              <button
                type="button"
                aria-label="Close"
                onClick={onClose}
                className="inline-flex size-7 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand"
              >
                <X size={16} aria-hidden />
              </button>
            </header>

            <div className="flex flex-col gap-4 px-5 py-4">
              <fieldset className="flex flex-col gap-1.5">
                <legend className={`${LABEL} mb-1.5`}>Provider</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {providers.map((p) => (
                    <label key={p} className="inline-flex cursor-pointer items-center gap-1.5 text-[13px]">
                      <input
                        type="radio"
                        name={`${id}-provider`}
                        value={p}
                        data-testid={`settings-provider-${p}`}
                        checked={draft.provider === p}
                        onChange={() => update({ provider: p })}
                        className="accent-[var(--brand)]"
                      />
                      {PROVIDER_LABEL[p]}
                    </label>
                  ))}
                </div>
                <p className="text-[12px] leading-[18px] text-muted">
                  {draft.provider === "server" && serverDefault
                    ? `Using server default: ${serverDefault.provider} · ${serverDefault.model}`
                    : PROVIDER_HINT[draft.provider]}
                </p>
              </fieldset>

              {draft.provider === "openai" && (
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={`${id}-base`} className={LABEL}>
                    Base URL
                  </label>
                  <input
                    id={`${id}-base`}
                    data-testid="settings-base-url"
                    value={draft.baseUrl}
                    maxLength={500}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="https://api.example.com/v1"
                    onChange={(e) => update({ baseUrl: e.target.value })}
                    className={FIELD}
                  />
                  <div role="group" aria-label="Presets" className="flex flex-wrap gap-1.5">
                    {(Object.keys(PRESETS) as PresetId[]).map((p) => (
                      <button
                        key={p}
                        type="button"
                        data-testid={`settings-preset-${p}`}
                        aria-pressed={activePreset === p}
                        onClick={() => update({ baseUrl: PRESETS[p].baseUrl, model: PRESETS[p].model })}
                        className={CHIP}
                      >
                        {PRESETS[p].label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {(draft.provider === "openai" || draft.provider === "anthropic") && (
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={`${id}-model`} className={LABEL}>
                    Model
                  </label>
                  <input
                    id={`${id}-model`}
                    data-testid="settings-model"
                    value={draft.model}
                    maxLength={200}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={draft.provider === "anthropic" ? DEFAULT_ANTHROPIC_MODEL : "e.g. gpt-4.1-mini"}
                    onChange={(e) => update({ model: e.target.value })}
                    className={FIELD}
                  />
                </div>
              )}

              {showKeyField && (
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={`${id}-key`} className={LABEL}>
                    API key
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      id={`${id}-key`}
                      data-testid="settings-api-key"
                      type={showKey ? "text" : "password"}
                      value={draft.apiKey}
                      autoComplete="off"
                      spellCheck={false}
                      aria-describedby={`${id}-key-hint`}
                      onChange={(e) => update({ apiKey: e.target.value })}
                      className={FIELD}
                    />
                    <button
                      type="button"
                      data-testid="settings-api-key-toggle"
                      aria-label={showKey ? "Hide API key" : "Show API key"}
                      aria-pressed={showKey}
                      onClick={() => setShowKey((v) => !v)}
                      className={`${BTN} px-2`}
                    >
                      {showKey ? <EyeOff size={15} aria-hidden /> : <Eye size={15} aria-hidden />}
                    </button>
                  </div>
                  <p id={`${id}-key-hint`} className="text-[12px] text-muted">
                    Stored only in this browser
                  </p>
                </div>
              )}

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  data-testid="settings-test"
                  className={BTN}
                  onClick={runTest}
                  disabled={test.kind === "running"}
                >
                  {test.kind === "running" && <LoaderCircle size={14} aria-hidden className="animate-spin motion-reduce:animate-none" />}
                  Test connection
                </button>
                <p
                  data-testid="settings-test-result"
                  data-kind={test.kind}
                  role="status"
                  aria-live="polite"
                  className={`min-w-0 flex-1 text-[12px] leading-[18px] ${test.kind === "error" ? "text-danger" : "text-muted"}`}
                >
                  {test.kind === "ok" || test.kind === "error" ? test.text : test.kind === "running" ? "Testing…" : ""}
                </p>
              </div>
            </div>

            <footer className="flex items-center gap-3 border-t border-border px-5 py-3">
              <p data-testid="settings-error" role="alert" className="min-w-0 flex-1 text-[13px] text-danger">
                {error}
              </p>
              <button type="button" data-testid="settings-cancel" className={BTN} onClick={onClose}>
                Cancel
              </button>
              <button type="submit" data-testid="settings-save" className={PRIMARY}>
                Save
              </button>
            </footer>
          </form>
        </motion.div>
      </div>
    </motion.div>
  );
}
