import type { MediaItem, MediaKind } from '../types';
import { useStore } from '../store';
import { uid } from '../utils/id';
import { computePeaks, decodeToMono } from './audio';
import { player } from './player';
import { saveMediaFile } from './persist';

const IMAGE_DURATION = 5;

function kindOf(file: File): MediaKind | null {
  if (file.type.startsWith('video/')) return 'video';
  if (file.type.startsWith('audio/')) return 'audio';
  if (file.type.startsWith('image/')) return 'image';
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (['mp4', 'mov', 'webm', 'mkv', 'm4v', 'ogv'].includes(ext)) return 'video';
  if (['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus'].includes(ext)) return 'audio';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif'].includes(ext)) return 'image';
  return null;
}

function probeVideo(url: string): Promise<{ duration: number; width: number; height: number; thumb?: string }> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'auto';
    v.src = url;
    v.onerror = () => reject(new Error('Unsupported video format'));
    v.onloadedmetadata = () => {
      const duration = Number.isFinite(v.duration) ? v.duration : 0;
      v.currentTime = Math.min(1, duration / 3);
    };
    v.onseeked = () => {
      const c = document.createElement('canvas');
      const w = 160;
      const h = Math.round((w * (v.videoHeight || 9)) / (v.videoWidth || 16));
      c.width = w;
      c.height = h;
      let thumb: string | undefined;
      try {
        c.getContext('2d')!.drawImage(v, 0, 0, w, h);
        thumb = c.toDataURL('image/jpeg', 0.7);
      } catch {
        /* ignore */
      }
      resolve({ duration: v.duration, width: v.videoWidth, height: v.videoHeight, thumb });
      v.removeAttribute('src');
      v.load();
    };
  });
}

function probeAudio(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const a = document.createElement('audio');
    a.preload = 'metadata';
    a.src = url;
    a.onloadedmetadata = () => resolve(a.duration);
    a.onerror = () => reject(new Error('Unsupported audio format'));
  });
}

function probeImage(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error('Unsupported image'));
    img.src = url;
  });
}

export async function importFile(file: File, existingId?: string): Promise<MediaItem | null> {
  const kind = kindOf(file);
  const store = useStore.getState();
  if (!kind) {
    store.setUI({ status: `Skipped unsupported file: ${file.name}` });
    return null;
  }
  const url = URL.createObjectURL(file);
  const id = existingId ?? uid('media');
  let item: MediaItem;
  try {
    if (kind === 'video') {
      const p = await probeVideo(url);
      item = { id, name: file.name, kind, url, duration: p.duration, width: p.width, height: p.height, hasAudio: true, thumbnail: p.thumb };
    } else if (kind === 'audio') {
      const d = await probeAudio(url);
      item = { id, name: file.name, kind, url, duration: d, width: 0, height: 0, hasAudio: true };
    } else {
      const p = await probeImage(url);
      item = { id, name: file.name, kind, url, duration: IMAGE_DURATION, width: p.width, height: p.height, hasAudio: false, thumbnail: url };
    }
  } catch (err) {
    store.setUI({ status: `Could not import ${file.name}: ${(err as Error).message}` });
    URL.revokeObjectURL(url);
    return null;
  }
  if (!existingId) store.addMedia(item);
  else store.updateMedia(id, item);
  player.setMedia(useStore.getState().media);
  if (!existingId) void saveMediaFile(id, file);

  if (kind !== 'image') {
    // Waveform peaks in the background.
    decodeToMono(url, 8000)
      .then((samples) => useStore.getState().updateMedia(id, { peaks: computePeaks(samples, 8000) }))
      .catch(() => useStore.getState().updateMedia(id, { hasAudio: false }));
  }
  return item;
}

export async function importFiles(files: FileList | File[]) {
  const list = Array.from(files);
  const store = useStore.getState();
  store.setUI({ status: `Importing ${list.length} file(s)…` });
  const items: MediaItem[] = [];
  for (const f of list) {
    const m = await importFile(f);
    if (m) items.push(m);
  }
  useStore.getState().setUI({ status: `Imported ${items.length} file(s)` });
  return items;
}
