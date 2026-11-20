/** Save JSON as a file via a Blob + object URL (revoked after the click). */
export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Defer so the browser has started the download before the URL goes away.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
