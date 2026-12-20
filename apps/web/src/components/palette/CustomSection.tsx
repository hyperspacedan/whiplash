"use client";

import { Copy, Ellipsis, PenLine, Pencil, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { countInstances, duplicateComponentDef, removeComponentDef } from "../../doc/componentDefs";
import { customKind, type ComponentDef } from "../../domain/componentDefs";
import { DrawingSvg } from "../../drawing/DrawingSvg";
import { useComponentDef } from "../../hooks/useComponentDefs";
import { DeleteDefConfirm, type DeleteDefTarget } from "../custom/DeleteDefConfirm";
import { isolateKey } from "../custom/isolateKey";
import { useBoard } from "../editor/BoardContext";

export type ItemHandlers = {
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
};

export const ITEM_CLASS =
  "group flex w-full cursor-grab touch-none items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] text-foreground transition-colors select-none hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand active:cursor-grabbing";

const MENU_ITEM =
  "flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[13px] text-foreground hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none";

type MenuAction = "edit" | "duplicate" | "delete";

/** Edit / Duplicate / Delete for one definition. Arrow keys move between items; Escape closes. */
function ItemMenu({ id, onAction, onClose }: { id: string; onAction: (a: MenuAction) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  // On open: focus the first item; a pointer press outside the item closes the menu.
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const onPointerDown = (e: globalThis.PointerEvent) => {
      const li = ref.current?.parentElement;
      if (li && e.target instanceof Node && !li.contains(e.target)) onCloseRef.current();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);

  // Menu keys never reach the canvas (Delete on a focused item must not delete the selection).
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    isolateKey(e);
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      items[(i + step + items.length) % items.length]?.focus();
    }
  };

  const item = (action: MenuAction, icon: ReactNode, label: string, danger = false) => (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      data-testid={`palette-item-${action}-${id}`}
      onClick={() => onAction(action)}
      className={`${MENU_ITEM} ${danger ? "text-danger" : ""}`}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <div
      ref={ref}
      role="menu"
      aria-label="Component actions"
      onKeyDown={onKeyDown}
      onKeyUp={isolateKey}
      className="absolute top-full right-1 z-20 mt-0.5 w-36 overflow-hidden rounded-md border border-border bg-surface py-1 shadow-[var(--shadow-md)]"
    >
      {item("edit", <Pencil size={14} aria-hidden className="text-muted" />, "Edit")}
      {item("duplicate", <Copy size={14} aria-hidden className="text-muted" />, "Duplicate")}
      {item("delete", <Trash2 size={14} aria-hidden />, "Delete", true)}
    </div>
  );
}

/** A board-scoped custom component: its hand-drawn icon and name, plus its actions menu. */
function CustomPaletteItem({
  def,
  menuOpen,
  onToggleMenu,
  onAction,
  onPointerDown,
  onKeyDown,
}: {
  def: ComponentDef;
  menuOpen: boolean;
  onToggleMenu: (open: boolean) => void;
  onAction: (a: MenuAction, trigger: HTMLButtonElement | null) => void;
} & ItemHandlers) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const close = () => {
    onToggleMenu(false);
    triggerRef.current?.focus();
  };
  return (
    <li className="relative">
      <button
        type="button"
        data-testid={`palette-item-${customKind(def.id)}`}
        title={def.description || def.name}
        onPointerDown={onPointerDown}
        onKeyDown={onKeyDown}
        className={`${ITEM_CLASS} pr-8`}
      >
        <span className="wl-chip wl-chip-sm wl-chip-drawing" aria-hidden>
          <DrawingSvg shapes={def.drawing} size={18} title={def.name} />
        </span>
        <span className="truncate">{def.name}</span>
      </button>
      <button
        ref={triggerRef}
        type="button"
        data-testid={`palette-item-menu-${def.id}`}
        aria-label={`Actions for ${def.name}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => onToggleMenu(!menuOpen)}
        className="absolute top-1/2 right-1 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-subtle transition-colors hover:bg-border hover:text-foreground focus-visible:text-foreground focus-visible:outline-2 focus-visible:outline-brand aria-expanded:bg-border aria-expanded:text-foreground"
      >
        <Ellipsis size={15} aria-hidden />
      </button>
      {menuOpen && (
        <ItemMenu
          id={def.id}
          onClose={close}
          onAction={(a) => {
            close();
            onAction(a, triggerRef.current);
          }}
        />
      )}
    </li>
  );
}

type Props = {
  /** Definitions to list (already filtered by the palette search). */
  defs: ComponentDef[];
  /** No definitions on the board and no search: show the call to action instead. */
  empty: boolean;
  handlers: (kind: string) => ItemHandlers;
  onNewCustom: () => void;
  onEditDef: (defId: string) => void;
};

/** The palette's "This board" section: the board's custom components, with Edit, Duplicate and Delete. */
export function CustomSection({ defs, empty, handlers, onNewCustom, onEditDef }: Props) {
  const { doc, endGesture } = useBoard();
  const sectionRef = useRef<HTMLElement>(null);
  // Per-user UI state: which item's menu is open, and the delete awaiting confirmation.
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<DeleteDefTarget | null>(null);
  // Polite screen-reader announcement (per-user UI text, not diagram state).
  const [announcement, setAnnouncement] = useState("");

  // A peer deleted the def under the open confirm: cancel it, keeping focus in the section (the item is gone).
  const pendingDef = useComponentDef(pendingDelete?.defId ?? null);
  const orphaned = pendingDelete !== null && pendingDef === null;
  const orphanedName = orphaned ? pendingDelete.name : null;
  useEffect(() => {
    if (orphanedName === null) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reacting to an external (Y.Doc) change
    setPendingDelete(null);
    setAnnouncement(`“${orphanedName}” was deleted by someone else.`);
    const id = requestAnimationFrame(() => sectionRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(id);
  }, [orphanedName]);

  const remove = (defId: string) => {
    endGesture();
    removeComponentDef(doc, defId); // one transaction: def and instance conversion undo together
    endGesture();
  };

  const onAction = (def: ComponentDef, action: MenuAction) => {
    if (action === "edit") {
      endGesture();
      onEditDef(def.id);
    } else if (action === "duplicate") {
      endGesture();
      duplicateComponentDef(doc, def.id);
      endGesture();
    } else {
      if (countInstances(doc, def.id) > 0) {
        setAnnouncement("");
        setPendingDelete({ defId: def.id, name: def.name });
      } else {
        remove(def.id);
        // The item (and the focused trigger) is gone: keep focus in the section.
        sectionRef.current?.focus({ preventScroll: true });
      }
    }
  };

  // The live region stays mounted at one place, even while the section is hidden, so announcements are never cut off.
  const visible = empty || defs.length > 0;
  return (
    <>
      {visible && (
        <section
          ref={sectionRef}
          tabIndex={-1}
          data-testid="palette-custom-section"
          data-tour="custom-section"
          aria-labelledby="palette-custom"
          className="mt-3 outline-none"
        >
          <h2 id="palette-custom" className="px-2 pb-1 text-[11px] font-medium tracking-wide text-muted uppercase">
            This board
          </h2>
          {empty ? (
            <button
              type="button"
              data-testid="palette-custom-new"
              onClick={onNewCustom}
              className="flex w-full items-center gap-2.5 rounded-md border border-dashed border-border-strong px-2 py-2 text-left text-[13px] text-muted transition-colors hover:border-brand hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand"
            >
              <PenLine size={14} aria-hidden className="flex-none" />
              Draw your own component
            </button>
          ) : (
            <ul>
              {defs.map((def) => (
                <CustomPaletteItem
                  key={def.id}
                  def={def}
                  menuOpen={menuFor === def.id}
                  onToggleMenu={(open) => setMenuFor(open ? def.id : null)}
                  onAction={(a) => onAction(def, a)}
                  {...handlers(customKind(def.id))}
                />
              ))}
            </ul>
          )}
          <DeleteDefConfirm
            target={pendingDelete}
            onCancel={() => setPendingDelete(null)}
            onConfirm={(defId) => {
              setPendingDelete(null);
              remove(defId);
              // After the confirm's containment lets go, keep focus in the section (the item is gone).
              requestAnimationFrame(() => sectionRef.current?.focus({ preventScroll: true }));
            }}
          />
        </section>
      )}
      <p data-testid="palette-custom-status" role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </>
  );
}
