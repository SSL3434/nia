import type { Caption, ProjectState } from '../types';
import { decodeToMono } from './audio';
import { buildCaptions, type AsrChunk } from './captions';
import { uid } from '../utils/id';

const SR = 16000;

export const WHISPER_MODELS = [
  { id: 'Xenova/whisper-tiny', label: 'Tiny (fast, ~40 MB, multilingual)' },
  { id: 'Xenova/whisper-base', label: 'Base (balanced, ~80 MB, multilingual)' },
  { id: 'Xenova/whisper-small', label: 'Small (accurate, ~250 MB, multilingual)' },
  { id: 'Xenova/whisper-tiny.en', label: 'Tiny English-only' },
  { id: 'Xenova/whisper-base.en', label: 'Base English-only' },
];

/** Mix the audible timeline audio down to 16 kHz mono for speech recognition. */
export async function mixTimelineAudio(
  state: Pick<ProjectState, 'clips' | 'tracks' | 'media'>,
  opts: { includeAudioTracks: boolean; range?: [number, number] },
): Promise<{ samples: Float32Array; offset: number }> {
  const tracks = new Map(state.tracks.map((t) => [t.id, t]));
  const clips = state.clips.filter((c) => {
    const tr = tracks.get(c.trackId);
    const m = state.media.find((x) => x.id === c.mediaId);
    if (!tr || tr.muted || !m || !m.hasAudio || c.volume <= 0) return false;
    if (tr.kind === 'audio' && !opts.includeAudioTracks) return false;
    return true;
  });
  const start = opts.range?.[0] ?? 0;
  const end = opts.range?.[1] ?? clips.reduce((mx, c) => Math.max(mx, c.start + c.duration), 0);
  const out = new Float32Array(Math.max(1, Math.ceil((end - start) * SR)));
  for (const c of clips) {
    const m = state.media.find((x) => x.id === c.mediaId)!;
    const src = await decodeToMono(m.url, SR);
    const a = Math.max(c.start, start);
    const b = Math.min(c.start + c.duration, end);
    for (let i = Math.floor((a - start) * SR); i < Math.floor((b - start) * SR); i++) {
      const tl = start + i / SR;
      const si = Math.floor((c.in + (tl - c.start) * c.speed) * SR);
      if (si >= 0 && si < src.length) out[i] += src[si] * Math.min(1, c.volume);
    }
  }
  return { samples: out, offset: start };
}

/** Run Whisper on 16 kHz mono audio and return the raw timestamped chunks. */
export async function transcribeRaw(
  audio: Float32Array,
  opts: { model: string; language?: string; wordLevel: boolean },
  onProgress: (stage: string, p: number) => void,
): Promise<{ chunks: AsrChunk[]; wordLevel: boolean }> {
  const worker = new Worker(new URL('./whisperWorker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise<{ chunks: AsrChunk[]; wordLevel: boolean }>((resolve, reject) => {
      worker.onmessage = (e) => {
        const d = e.data;
        if (d.type === 'progress') onProgress(d.stage, d.progress);
        else if (d.type === 'result') resolve(d);
        else if (d.type === 'error')
          reject(
            new Error(
              /fetch|network|load/i.test(d.error)
                ? `Couldn't download the speech model from huggingface.co (${d.error}). Check your internet connection / firewall and try again.`
                : d.error,
            ),
          );
      };
      worker.onerror = (e) => reject(new Error(e.message || 'Transcription worker failed'));
      worker.postMessage({ audio, model: opts.model, language: opts.language, wordLevel: opts.wordLevel }, [audio.buffer]);
    });
  } finally {
    worker.terminate();
  }
}

export async function transcribe(
  audio: Float32Array,
  opts: { model: string; language?: string; wordLevel: boolean; maxChars: number; offset: number },
  onProgress: (stage: string, p: number) => void,
): Promise<Caption[]> {
  const res = await transcribeRaw(audio, opts, onProgress);
  return buildCaptions(res.chunks, {
    maxChars: opts.maxChars,
    maxDuration: 3.5,
    wordLevel: res.wordLevel,
    offset: opts.offset,
    makeId: () => uid('cap'),
  });
}
