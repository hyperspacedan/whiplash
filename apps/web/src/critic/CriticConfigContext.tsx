"use client";

import { createContext, useContext } from "react";
import type { CriticServerDefault } from "./types";

/**
 * Design §4.5: the server's default provider, read at request time by the page and passed down,
 * so the settings panel can show "Using server default" without an extra fetch.
 */
export type CriticConfig = { serverDefault: CriticServerDefault | null };

export const CriticConfigContext = createContext<CriticConfig>({ serverDefault: null });

export function useCriticConfig(): CriticConfig {
  return useContext(CriticConfigContext);
}
