/**
 * dataExportShare (web) — triggers a browser download of the export JSON.
 * No native file-system or sharing modules: a Blob + synthetic <a download>.
 */

export async function deliverExport(json: string, filename: string): Promise<boolean> {
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Revoke on the next tick so the download has started.
  setTimeout(() => URL.revokeObjectURL(url), 0);
  return true;
}
