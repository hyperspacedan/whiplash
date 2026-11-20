import { parseTopology, type Topology } from "../domain/topology";

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

export type ReadTopologyResult = { ok: true; topology: Topology } | { ok: false; error: string };

/** Read + validate an uploaded topology file. Errors are ready-to-show toast text. */
export async function readTopologyFile(file: File): Promise<ReadTopologyResult> {
  if (file.size > MAX_IMPORT_BYTES) return { ok: false, error: "Import failed — file is larger than 5 MB" };
  let text: string;
  try {
    text = await file.text();
  } catch {
    return { ok: false, error: "Import failed — couldn't read the file" };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: "Import failed — not valid JSON" };
  }
  const r = parseTopology(json);
  return r.ok ? r : { ok: false, error: `Import failed — ${r.error}` };
}
