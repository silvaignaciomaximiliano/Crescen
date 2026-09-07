/**
 * dataExportShare (native: iOS/Android) — writes the export JSON to a file and
 * opens the system share sheet so the user can save it to Files/Drive/Mail.
 *
 * Uses the SDK 56 object-based expo-file-system API (File/Paths) and expo-sharing.
 * The web variant (dataExportShare.web.ts) triggers a browser download instead.
 */
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

/**
 * Deliver the export to the user. Returns true if the share sheet was opened,
 * false if sharing is unavailable on the device.
 */
export async function deliverExport(json: string, filename: string): Promise<boolean> {
  // Write to the cache directory — this is a transient artifact, safe to be
  // reclaimed by the OS. The share sheet copies it wherever the user chooses.
  const file = new File(Paths.cache, filename);
  if (file.exists) file.delete();
  file.create();
  file.write(json);

  const available = await Sharing.isAvailableAsync();
  if (!available) return false;

  await Sharing.shareAsync(file.uri, {
    mimeType: 'application/json',
    UTI: 'public.json',
    dialogTitle: 'Exportar mis datos',
  });
  return true;
}
