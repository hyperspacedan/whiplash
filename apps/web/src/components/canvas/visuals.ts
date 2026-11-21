import {
  Bell,
  Box,
  Clock,
  Cloud,
  Cog,
  Database,
  DatabaseZap,
  DoorOpen,
  ExternalLink,
  Globe,
  HardDrive,
  KeyRound,
  ListOrdered,
  Network,
  Search,
  ShieldCheck,
  Smartphone,
  Split,
  SquareDashed,
  StickyNote,
  Warehouse,
  Waves,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { CSSProperties } from "react";
import { getCatalogEntry } from "../../domain/catalog";
import type { KindVisual as ResolvedVisual } from "../../domain/kinds";
import { GROUP_KIND, NOTE_KIND } from "../../domain/topology";

/**
 * Explicit registry of the lucide icons the catalog names. Importing the full
 * `icons` map would pull every lucide icon into the bundle.
 */
export const ICONS: Record<string, LucideIcon> = {
  Bell,
  Box,
  Clock,
  Cloud,
  Cog,
  Database,
  DatabaseZap,
  DoorOpen,
  ExternalLink,
  Globe,
  HardDrive,
  KeyRound,
  ListOrdered,
  Network,
  Search,
  ShieldCheck,
  Smartphone,
  Split,
  SquareDashed,
  StickyNote,
  Warehouse,
  Waves,
  Zap,
};

/**
 * Tailwind palette values per catalog accent token: 600 for light surfaces,
 * 400 for dark ones (icons need ≥3:1 against the card in both themes).
 */
export const ACCENTS: Record<string, { light: string; dark: string }> = {
  slate: { light: "#475569", dark: "#94a3b8" },
  zinc: { light: "#52525b", dark: "#a1a1aa" },
  cyan: { light: "#0891b2", dark: "#22d3ee" },
  violet: { light: "#7c3aed", dark: "#a78bfa" },
  indigo: { light: "#4f46e5", dark: "#818cf8" },
  sky: { light: "#0284c7", dark: "#38bdf8" },
  teal: { light: "#0d9488", dark: "#2dd4bf" },
  emerald: { light: "#059669", dark: "#34d399" },
  red: { light: "#dc2626", dark: "#f87171" },
  amber: { light: "#d97706", dark: "#fbbf24" },
  orange: { light: "#ea580c", dark: "#fb923c" },
  lime: { light: "#65a30d", dark: "#a3e635" },
  fuchsia: { light: "#c026d3", dark: "#e879f9" },
};

export type KindVisual = { icon: LucideIcon; accent: string; name: string };

export function getKindVisual(kind: string): KindVisual {
  if (kind === NOTE_KIND) return { icon: StickyNote, accent: "amber", name: "Note" };
  if (kind === GROUP_KIND) return { icon: SquareDashed, accent: "zinc", name: "Group" };
  const entry = getCatalogEntry(kind);
  return {
    icon: (entry && ICONS[entry.icon]) || Box,
    accent: entry && ACCENTS[entry.accent] ? entry.accent : "zinc",
    name: entry?.name ?? kind,
  };
}

/** Accent token for a resolved kind visual; drawings and deleted defs use the neutral one. */
export function visualAccent(visual: ResolvedVisual): string {
  return visual.type === "icon" && ACCENTS[visual.accent] ? visual.accent : "zinc";
}

/** Inline custom properties consumed by the `.accent-scope` rules in globals.css. */
export function accentStyle(accent: string): CSSProperties {
  const a = ACCENTS[accent] ?? ACCENTS.zinc;
  return { "--accent-l": a.light, "--accent-d": a.dark } as CSSProperties;
}

const nf = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
export const formatRps = (n: number | null) => (n === null ? "—" : nf.format(n));
