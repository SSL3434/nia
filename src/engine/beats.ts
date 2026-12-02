import type { BeatAnalysis } from '../types';
import type { BeatOptions } from './beatDetect';
import { decodeToMono } from './audio';

const SR = 22050;
let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (r: BeatAnalysis) => void; reject: (e: Error) => void }>();

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('./beatWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.error) p.reject(new Error(e.data.error));
      else p.resolve(e.data.result);
    };
  }
  return worker;
}

/** Decode a media URL and run beat analysis off the main thread. Times are in source seconds. */
export async function detectBeats(url: string, opts: BeatOptions = {}): Promise<BeatAnalysis> {
  const samples = await decodeToMono(url, SR);
  const copy = new Float32Array(samples); // the cached buffer must stay usable
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ id, samples: copy, sampleRate: SR, opts }, [copy.buffer]);
  });
}
