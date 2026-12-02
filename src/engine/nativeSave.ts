/**
 * Saving files from inside the Android app. A WebView can't do browser downloads, so the file
 * is written to Documents/Nia Studio (or the app cache if that's not allowed) and then offered
 * through the Android share sheet (Photos, Drive, WhatsApp, Files…).
 */
import { Capacitor } from '@capacitor/core';

export const isNativeApp = () => Capacitor.isNativePlatform();

function chunkToBase64(bytes: Uint8Array): string {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(bin);
}

export async function saveNative(blob: Blob, name: string, share = true): Promise<string> {
  const { Filesystem, Directory } = await import('@capacitor/filesystem');
  const { Share } = await import('@capacitor/share');
  const CHUNK = 3 * 1024 * 1024; // multiple of 3 so base64 chunks concatenate cleanly

  const write = async (directory: (typeof Directory)[keyof typeof Directory], path: string) => {
    let uri = '';
    for (let off = 0; off < blob.size || off === 0; off += CHUNK) {
      const data = chunkToBase64(new Uint8Array(await blob.slice(off, off + CHUNK).arrayBuffer()));
      if (off === 0) uri = (await Filesystem.writeFile({ path, data, directory, recursive: true })).uri;
      else await Filesystem.appendFile({ path, data, directory });
      if (blob.size === 0) break;
    }
    return uri;
  };

  let uri: string;
  let where: string;
  try {
    uri = await write(Directory.Documents, `Nia Studio/${name}`);
    where = `Documents/Nia Studio/${name}`;
  } catch {
    uri = await write(Directory.Cache, name);
    where = name;
  }
  if (share) try {
    await Share.share({ title: name, files: [uri], dialogTitle: 'Save or share' });
  } catch {
    /* share sheet dismissed */
  }
  return where;
}
