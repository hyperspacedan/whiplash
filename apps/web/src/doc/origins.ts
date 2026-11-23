export const LOCAL_ORIGIN = "local";
export const IMPORT_ORIGIN = "import";
/** A critic fix: undoable, one step per fix. */
export const FIX_ORIGIN = "critic-fix";
/** Writes to the critiques map (live rules, AI runs, status changes). Never undoable. */
export const RECONCILE_ORIGIN = "critique-reconcile";
