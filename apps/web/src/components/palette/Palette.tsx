"use client";

import { Search } from "lucide-react";
import { createPortal } from "react-dom";
import { useDeferredValue, useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { CATALOG } from "../../domain/catalog";
import { customKind, parseCustomKind, type ComponentDef } from "../../domain/componentDefs";
import { DrawingSvg } from "../../drawing/DrawingSvg";
import { useComponentDefs } from "../../hooks/useComponentDefs";
import { useBoard } from "../editor/BoardContext";
import { ROLE_LABELS, ROLES } from "../../domain/roles";
import { GROUP_KIND, NOTE_KIND } from "../../domain/topology";
import { accentStyle, getKindVisual } from "../canvas/visuals";
import { useDnD, type DragGhost } from "./useDnD";

type Item = { kind: string; name: string; description: string; haystack: string };
type Section = { id: string; title: string; items: Item[] };

const SECTIONS: Section[] = [
  ...ROLES.map((role) => ({
    id: role,
    title: ROLE_LABELS[role],
    items: CATALOG.filter((c) => c.role === role).map((c) => ({
      kind: c.kind,
      name: c.name,
      description: c.description,
      haystack: `${c.name} ${c.kind} ${ROLE_LABELS[role]} ${c.description}`.toLowerCase(),
    })),
  })),
  {
    id: "annotate",
    title: "Annotate",
    items: [
      { kind: NOTE_KIND, name: "Note", description: "Sticky note for context and assumptions.", haystack: "note sticky annotate text" },
      { kind: GROUP_KIND, name: "Group", description: "Box that groups components, e.g. a VPC or region.", haystack: "group box region vpc annotate" },
    ],
  },
].filter((s) => s.items.length > 0);

const ITEM_CLASS =
  "group flex w-full cursor-grab touch-none items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] text-foreground transition-colors select-none hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand active:cursor-grabbing";

type ItemHandlers = {
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
};

/** A board-scoped custom component: its hand-drawn icon and name. */
function CustomPaletteItem({ def, onPointerDown, onKeyDown }: { def: ComponentDef } & ItemHandlers) {
  return (
    <li>
      <button
        type="button"
        data-testid={`palette-item-${customKind(def.id)}`}
        title={def.description || def.name}
        onPointerDown={onPointerDown}
        onKeyDown={onKeyDown}
        className={ITEM_CLASS}
      >
        <span className="flex size-[22px] flex-none items-center justify-center rounded-md border border-border bg-surface" aria-hidden>
          <DrawingSvg shapes={def.drawing} size={18} title={def.name} />
        </span>
        <span className="truncate">{def.name}</span>
      </button>
    </li>
  );
}

function PaletteItem({ item, onPointerDown, onKeyDown }: { item: Item } & ItemHandlers) {
  const v = getKindVisual(item.kind);
  const Icon = v.icon;
  return (
    <li>
      <button
        type="button"
        data-testid={`palette-item-${item.kind}`}
        title={item.description}
        onPointerDown={onPointerDown}
        onKeyDown={onKeyDown}
        className={`accent-scope ${ITEM_CLASS}`}
        style={accentStyle(v.accent)}
      >
        <span className="wl-chip wl-chip-sm" aria-hidden>
          <Icon size={13} strokeWidth={2.25} />
        </span>
        <span className="truncate">{item.name}</span>
      </button>
    </li>
  );
}

function Ghost({ ghost, defs }: { ghost: DragGhost; defs: ComponentDef[] }) {
  const defId = parseCustomKind(ghost.kind);
  const def = defId === null ? undefined : defs.find((d) => d.id === defId);
  if (def) {
    return createPortal(
      <div
        aria-hidden
        className="pointer-events-none fixed top-0 left-0 z-50 flex items-center gap-2 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[13px] font-medium shadow-lg"
        style={{ transform: `translate(${ghost.x + 12}px, ${ghost.y + 12}px)` }}
      >
        <DrawingSvg shapes={def.drawing} size={18} title={def.name} />
        {def.name}
      </div>,
      document.body,
    );
  }
  const v = getKindVisual(ghost.kind);
  const Icon = v.icon;
  return createPortal(
    <div
      aria-hidden
      className="accent-scope pointer-events-none fixed top-0 left-0 z-50 flex items-center gap-2 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[13px] font-medium shadow-lg"
      style={{ ...accentStyle(v.accent), transform: `translate(${ghost.x + 12}px, ${ghost.y + 12}px)` }}
    >
      <span className="wl-chip wl-chip-sm">
        <Icon size={13} strokeWidth={2.25} />
      </span>
      {v.name}
    </div>,
    document.body,
  );
}

/** Catalog palette: search, role-grouped items, pointer drag onto the canvas. */
export function Palette() {
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const { ghost, onPointerDown, addAtViewportCentre } = useDnD();
  const { doc } = useBoard();
  const defs = useComponentDefs(doc);

  const handlers = (kind: string): ItemHandlers => ({
    onPointerDown: (e) => onPointerDown(kind, e),
    onKeyDown: (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        addAtViewportCentre(kind);
      }
    },
  });

  const sections = useMemo(() => {
    const q = deferred.trim().toLowerCase();
    if (!q) return SECTIONS;
    return SECTIONS.map((s) => ({ ...s, items: s.items.filter((i) => i.haystack.includes(q)) })).filter(
      (s) => s.items.length > 0,
    );
  }, [deferred]);

  const customDefs = useMemo(() => {
    const q = deferred.trim().toLowerCase();
    if (!q) return defs;
    return defs.filter((d) => `${d.name} ${d.description} custom`.toLowerCase().includes(q));
  }, [defs, deferred]);

  return (
    <aside
      data-testid="palette"
      aria-label="Component palette"
      className="flex h-full w-60 flex-none flex-col border-r border-border bg-surface"
    >
      <div className="border-b border-border p-3">
        <label className="relative block">
          <span className="sr-only">Search components</span>
          <Search size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-subtle" aria-hidden />
          <input
            data-testid="palette-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search components"
            autoComplete="off"
            spellCheck={false}
            className="h-8 w-full rounded-md border border-border bg-background pr-2 pl-8 text-[13px] text-foreground placeholder:text-subtle focus:border-brand focus:ring-2 focus:ring-brand-soft focus:outline-none"
          />
        </label>
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto px-2 pt-1 pb-4">
        {customDefs.length > 0 && (
          <section data-testid="palette-custom-section" aria-labelledby="palette-custom" className="mt-3">
            <h2 id="palette-custom" className="px-2 pb-1 text-[11px] font-medium tracking-wide text-muted uppercase">
              This board
            </h2>
            <ul>
              {customDefs.map((def) => (
                <CustomPaletteItem key={def.id} def={def} {...handlers(customKind(def.id))} />
              ))}
            </ul>
          </section>
        )}
        {sections.length === 0 && customDefs.length === 0 ? (
          <p className="px-2 py-6 text-center text-[13px] text-muted">No components match “{query.trim()}”.</p>
        ) : (
          sections.map((s) => (
            <section key={s.id} aria-labelledby={`palette-${s.id}`} className="mt-3">
              <h2 id={`palette-${s.id}`} className="px-2 pb-1 text-[11px] font-medium tracking-wide text-muted uppercase">
                {s.title}
              </h2>
              <ul>
                {s.items.map((item) => (
                  <PaletteItem key={item.kind} item={item} {...handlers(item.kind)} />
                ))}
              </ul>
            </section>
          ))
        )}
      </nav>

      <p className="border-t border-border px-4 py-2.5 text-[11px] leading-4 text-muted">
        Drag onto the canvas, or press Enter
      </p>
      {ghost ? <Ghost ghost={ghost} defs={defs} /> : null}
    </aside>
  );
}
