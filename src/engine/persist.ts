/**
 * Autosave to IndexedDB: project JSON + the original media files, so a reload restores everything.
 */
import type { ProjectState } from '../types';

const DB = 'nia-studio';
const VERSION = 1;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
      if (!db.objectStoreNames.contains('project')) db.createObjectStore('project');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveMediaFile(id: string, file: File) {
  try {
    await tx('files', 'readwrite', (s) => s.put(file, id));
  } catch {
    /* storage may be unavailable (private mode / quota) */
  }
}

export async function loadMediaFile(id: string): Promise<File | undefined> {
  try {
    return await tx<File | undefined>('files', 'readonly', (s) => s.get(id) as IDBRequest<File | undefined>);
  } catch {
    return undefined;
  }
}

export async function deleteMediaFile(id: string) {
  try {
    await tx('files', 'readwrite', (s) => s.delete(id));
  } catch {
    /* ignore */
  }
}

export type SavedProject = Omit<ProjectState, 'media'> & { media: Omit<ProjectState['media'][number], 'url'>[] };

export async function saveProject(p: ProjectState) {
  const data: SavedProject = { ...p, media: p.media.map(({ url: _url, ...rest }) => rest) };
  try {
    await tx('project', 'readwrite', (s) => s.put(data, 'current'));
  } catch {
    /* ignore */
  }
}

export async function loadProject(): Promise<SavedProject | undefined> {
  try {
    return await tx<SavedProject | undefined>('project', 'readonly', (s) => s.get('current') as IDBRequest<SavedProject | undefined>);
  } catch {
    return undefined;
  }
}

export async function clearAll() {
  try {
    await tx('project', 'readwrite', (s) => s.clear());
    await tx('files', 'readwrite', (s) => s.clear());
  } catch {
    /* ignore */
  }
}
