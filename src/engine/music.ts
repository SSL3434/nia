/** Optional music: create tracks with the built-in generator and duck music under voices. */
import { clipEnd, useStore } from '../store';
import type { MediaItem } from '../types';
import { decodeToMono } from './audio';
import { adaptiveThresholdDb, findSpeechRanges } from './autoEdit';
import { computeEnergy } from './autoClips';
import { importFile } from './importer';
import { encodeWav, generateMusic, MUSIC_STYLES, type MusicStyle } from './musicGen';

/** A music choice: none, a generated style, or an imported audio media id. */
export type MusicChoice = 'none' | `gen:${MusicStyle}` | string;

export const GENERATED_PREFIX = 'Nia Music · ';

const styleName = (s: MusicStyle) => MUSIC_STYLES.find((x) => x.id === s)!.name;

/** Generate a track and add it to the project (with its exact beat grid). */
export async function createMusic(style: MusicStyle, seconds: number, seed = Math.floor(Math.random() * 1e6)): Promise<MediaItem | null> {
  const st = useStore.getState();
  st.setUI({ busy: { label: `Composing ${styleName(style)} music…`, progress: -1 } });
  try {
    const g = await generateMusic(style, seconds, seed);
    const wav = encodeWav(g.samples, g.sampleRate);
    const len = Math.round(g.samples[0].length / g.sampleRate);
    const file = new File([wav], `${GENERATED_PREFIX}${styleName(style)} ${g.bpm} BPM ${len}s.wav`, { type: 'audio/wav' });
    const item = await importFile(file);
    if (!item) return null;
    useStore.getState().updateMedia(item.id, { analysis: { ...g.analysis, energy: computeEnergy(g.samples[0], g.sampleRate, 10) } });
    useStore.getState().setUI({ status: `Created “${file.name}”` });
    return useStore.getState().media.find((m) => m.id === item.id) ?? null;
  } finally {
    useStore.getState().setUI({ busy: null });
  }
}

/** Resolve a choice to a media item, generating a track if needed (reuses a long-enough one). */
export async function ensureMusicMedia(choice: MusicChoice, minSeconds: number): Promise<MediaItem | null> {
  if (choice === 'none') return null;
  const media = useStore.getState().media;
  if (choice.startsWith('gen:')) {
    const style = choice.slice(4) as MusicStyle;
    const existing = media.find((m) => m.name.startsWith(`${GENERATED_PREFIX}${styleName(style)} `) && m.duration >= Math.min(minSeconds, 60));
    return existing ?? createMusic(style, Math.max(60, Math.min(180, minSeconds + 10)));
  }
  return media.find((m) => m.id === choice && m.kind === 'audio') ?? null;
}

/** Speech ranges (timeline time) from every audible clip except those on `excludeTrack`. */
export async function voiceRanges(excludeTrack: string): Promise<[number, number][]> {
  const st = useStore.getState();
  const tracks = new Map(st.tracks.map((t) => [t.id, t]));
  const out: [number, number][] = [];
  for (const c of st.clips) {
    const tr = tracks.get(c.trackId);
    const m = st.media.find((x) => x.id === c.mediaId);
    if (c.trackId === excludeTrack || !tr || tr.muted || !m?.hasAudio || c.volume <= 0) continue;
    if (m.name.startsWith(GENERATED_PREFIX)) continue;
    const sr = 16000;
    const samples = await decodeToMono(m.url, sr);
    const ranges = findSpeechRanges(samples, sr, { thresholdDb: adaptiveThresholdDb(samples, sr), minSilence: 0.5, padding: 0.15 });
    const srcEnd = c.in + c.duration * c.speed;
    for (const [a, b] of ranges) {
      const lo = Math.max(a, c.in);
      const hi = Math.min(b, srcEnd);
      if (hi - lo > 0.05) out.push([c.start + (lo - c.in) / c.speed, c.start + (hi - c.in) / c.speed]);
    }
  }
  out.sort((x, y) => x[0] - y[0]);
  const merged: [number, number][] = [];
  for (const r of out) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1] + 0.3) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged.map(([a, b]) => [Math.round(a * 1000) / 1000, Math.round(b * 1000) / 1000]);
}

/** Make a music clip dip under voices on the other tracks. */
export async function autoDuck(clipId: string, amount: number) {
  const st = useStore.getState();
  const clip = st.clips.find((c) => c.id === clipId);
  if (!clip) return;
  st.setUI({ busy: { label: 'Finding voices to duck under…', progress: -1 } });
  try {
    const all = await voiceRanges(clip.trackId);
    const ranges = all.filter(([a, b]) => b > clip.start && a < clipEnd(clip));
    useStore.getState().updateClip(clipId, { duck: { ranges, amount } });
    useStore.getState().setUI({ status: ranges.length ? `Music will dip under ${ranges.length} stretch(es) of talking` : 'No talking found on the other tracks' });
  } finally {
    useStore.getState().setUI({ busy: null });
  }
}

/** Seconds into the track to start from: the first downbeat when it's close to the start. */
export function musicStart(m: MediaItem): number {
  const d = m.analysis?.downbeats[0] ?? 0;
  return d > 0.05 && d < 4 ? d : 0;
}
