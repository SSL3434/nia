/**
 * Auto Clips: analyse a long video, suggest the best short clips, and open/export them.
 */
import { useStore, DEFAULT_CAPTION_STYLE } from '../store';
import { DEFAULT_EFFECTS, type Clip, type MediaItem } from '../types';
import { uid } from '../utils/id';
import { decodeToMono } from './audio';
import { adaptiveThresholdDb, findSpeechRanges } from './autoEdit';
import { computeEnergy, findClipCandidates, planClip, reframe, type ClipAnalysis, type ClipSuggestion, type Word } from './autoClips';
import { sceneDetectMedia } from './actions';
import { grabFrames } from './sceneDetect';
import { transcribeRaw } from './transcribe';
import { buildCaptions } from './captions';
import { download, exportVideo, supportedFormats } from './exporter';
import { ensureMusicMedia, musicStart, type MusicChoice } from './music';

export type ClipFormat = 'vertical' | 'square' | 'original';

export interface AutoClipsOptions {
  mediaId: string;
  targetLen: number;
  count: number;
  format: ClipFormat;
  captions: boolean;
  removeSilence: boolean;
  model: string;
  language?: string;
}

export interface AutoClipsResult {
  mediaId: string;
  options: AutoClipsOptions;
  analysis: ClipAnalysis;
  suggestions: ClipSuggestion[];
  thumbs: Record<string, string>;
  note?: string;
}

const busy = (label: string, progress = -1) => useStore.getState().setUI({ busy: { label, progress } });

function wordsFromChunks(chunks: { text: string; timestamp: [number, number | null] }[], wordLevel: boolean): Word[] {
  const out: Word[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    const s = c.timestamp[0];
    const e = c.timestamp[1] ?? chunks[i + 1]?.timestamp[0] ?? s + 1;
    const text = c.text.trim();
    if (!text || /^\[.*\]$|^\(.*\)$/.test(text)) continue;
    if (wordLevel) {
      out.push({ text, start: s, end: e });
      continue;
    }
    // Segment-level: spread the words across the segment by length.
    const ws = text.split(/\s+/);
    const total = ws.reduce((a, w) => a + w.length + 1, 0);
    let t = s;
    for (const w of ws) {
      const d = ((e - s) * (w.length + 1)) / total;
      out.push({ text: w, start: t, end: t + d });
      t += d;
    }
  }
  return out;
}

export async function findAutoClips(o: AutoClipsOptions): Promise<AutoClipsResult | null> {
  const st = useStore.getState();
  const m = st.media.find((x) => x.id === o.mediaId);
  if (!m || m.kind !== 'video') {
    st.setUI({ status: 'Pick a video to make clips from' });
    return null;
  }
  try {
    busy('Listening to the audio…');
    const sr = 16000;
    let samples: Float32Array = new Float32Array(0);
    try {
      samples = await decodeToMono(m.url, sr);
    } catch {
      /* video without audio */
    }
    const energy = samples.length ? computeEnergy(samples, sr, 10) : new Array(Math.ceil(m.duration * 10)).fill(0.5);
    const speech = samples.length ? findSpeechRanges(samples, sr, { thresholdDb: adaptiveThresholdDb(samples, sr), minSilence: 0.35, padding: 0.12 }) : [];

    let media: MediaItem = useStore.getState().media.find((x) => x.id === m.id)!;
    if (!media.focus || !media.scenes) {
      await sceneDetectMedia(media, 0.5);
      media = useStore.getState().media.find((x) => x.id === m.id)!;
    }
    busy('Finding the best moments…');

    let words: Word[] | undefined;
    let note: string | undefined;
    if (o.captions && samples.length) {
      try {
        const res = await transcribeRaw(new Float32Array(samples), { model: o.model, language: o.language, wordLevel: true }, (stage, p) =>
          busy(`${stage === 'Transcribing' ? 'Transcribing speech (this takes a while for long videos)' : stage}…`, p),
        );
        words = wordsFromChunks(res.chunks, res.wordLevel);
      } catch (e) {
        note = `Captions skipped: ${(e as Error).message}`;
      }
    }

    const analysis: ClipAnalysis = {
      duration: m.duration,
      energy,
      speech,
      scenes: media.scenes ?? [],
      motion: media.motion,
      motionRate: media.motionRate,
      focus: media.focus,
      words,
    };
    const suggestions = findClipCandidates(analysis, { targetLen: o.targetLen, count: o.count }, () => uid('sugg'));
    busy('Making previews…');
    const frames = await grabFrames(m.url, suggestions.map((s) => s.start + Math.min(1.5, (s.end - s.start) / 3))).catch(() => []);
    const thumbs: Record<string, string> = {};
    suggestions.forEach((s, i) => frames[i] && (thumbs[s.id] = frames[i]));

    const result: AutoClipsResult = { mediaId: m.id, options: o, analysis, suggestions, thumbs, note };
    useStore.getState().setUI({ autoClips: result, busy: null, status: `Found ${suggestions.length} clips in ${m.name}` });
    return result;
  } catch (e) {
    useStore.getState().setUI({ busy: null, status: `Auto Clips failed: ${(e as Error).message}` });
    return null;
  }
}

export function formatSize(format: ClipFormat, m: MediaItem): { width: number; height: number } {
  if (format === 'vertical') return { width: 1080, height: 1920 };
  if (format === 'square') return { width: 1080, height: 1080 };
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return m.width && m.height ? { width: even(m.width), height: even(m.height) } : { width: 1920, height: 1080 };
}

export interface ClipMusic {
  choice: MusicChoice;
  /** Music volume (linear gain). */
  level: number;
  /** Dip the music while people talk. */
  duck: boolean;
}

/** Music clips on A1 covering `duration`, looping the track if it's shorter. */
function musicClips(m: MediaItem, duration: number, music: ClipMusic, speech: [number, number][]): Clip[] {
  const loopIn = musicStart(m);
  const loopLen = Math.max(1, m.duration - loopIn - 0.05);
  const out: Clip[] = [];
  let t = 0;
  while (t < duration - 0.05) {
    const d = Math.min(loopLen, duration - t);
    out.push({
      id: uid('clip'),
      mediaId: m.id,
      trackId: 'A1',
      start: Math.round(t * 1000) / 1000,
      in: loopIn,
      duration: d,
      speed: 1,
      volume: music.level,
      effects: { ...DEFAULT_EFFECTS },
    });
    t += d;
  }
  if (!out.length) return out;
  out[0].fadeIn = Math.min(0.4, out[0].duration / 4);
  const last = out[out.length - 1];
  last.fadeOut = Math.min(1.5, Math.max(0.3, duration * 0.08), last.duration / 2);
  if (music.duck && speech.length) for (const c of out) c.duck = { ranges: speech, amount: 0.3 };
  return out;
}

/** Replace the timeline with one suggested clip (undoable), optionally with background music. */
export async function openClip(result: AutoClipsResult, s: ClipSuggestion, record = true, music?: ClipMusic) {
  const musicMedia = music ? await ensureMusicMedia(music.choice, s.end - s.start) : null;
  const st = useStore.getState();
  const m = st.media.find((x) => x.id === result.mediaId);
  if (!m) return;
  const o = result.options;
  const { width, height } = formatSize(o.format, m);
  const plan = planClip(result.analysis, s, { removeSilence: o.removeSilence });
  let t = 0;
  const clips: Clip[] = plan.pieces.map((p) => {
    const fr = o.format === 'original' ? { scale: 1, posX: 0 } : reframe(m.width, m.height, width, height, p.focusX);
    const c: Clip = {
      id: uid('clip'),
      mediaId: m.id,
      trackId: 'V1',
      start: Math.round(t * 1000) / 1000,
      in: p.in,
      duration: p.duration,
      speed: 1,
      volume: 1,
      effects: { ...DEFAULT_EFFECTS, scale: fr.scale, posX: fr.posX },
    };
    t += p.duration;
    return c;
  });
  const vertical = height > width;
  const captions = plan.words.length
    ? buildCaptions(
        plan.words.map((w) => ({ text: w.text, timestamp: [w.start, w.end] as [number, number] })),
        { maxChars: vertical ? 18 : 30, maxDuration: 2.5, wordLevel: true, makeId: () => uid('cap') },
      )
    : [];
  const bed = musicMedia && music ? musicClips(musicMedia, plan.duration, music, plan.speech) : [];
  if (record) st.checkpoint();
  useStore.setState({
    sequence: { ...st.sequence, width, height },
    clips: [...clips, ...bed],
    captions,
    markers: [],
    beatFx: { zoomPulse: 0, flash: 0, shake: 0 },
    captionStyle: { ...DEFAULT_CAPTION_STYLE, ...st.captionStyle, visible: true, position: vertical ? 0.7 : 0.82, fontSize: vertical ? 76 : 64 },
    selection: [],
    transitionSel: null,
    loopRange: null,
    playhead: 0,
  });
  if (record) st.setUI({ status: `Opened “${s.title}” on the timeline` });
}

let exportAbort: AbortController | null = null;
export const cancelClipExport = () => exportAbort?.abort();

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'clip';

/** Export each suggestion as its own video file, then restore the user's timeline. */
export async function exportClips(result: AutoClipsResult, list: ClipSuggestion[], music?: ClipMusic) {
  const st = useStore.getState();
  const saved = {
    sequence: st.sequence,
    clips: st.clips,
    captions: st.captions,
    markers: st.markers,
    beatFx: st.beatFx,
    captionStyle: st.captionStyle,
    playhead: st.playhead,
  };
  exportAbort = new AbortController();
  const fmt = supportedFormats().mp4 ? 'mp4' : 'webm';
  let done = 0;
  try {
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      await openClip(result, s, false, music);
      const seq = useStore.getState().sequence;
      const label = `Exporting clip ${i + 1} of ${list.length}`;
      busy(label, 0);
      const blob = await exportVideo({
        width: seq.width,
        height: seq.height,
        fps: 30,
        bitrate: 8e6,
        format: fmt,
        onProgress: (p) => busy(label, p),
        signal: exportAbort.signal,
      });
      const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
      await download(blob, `clip-${i + 1}-${slug(s.title)}.${ext}`, { share: false });
      done++;
    }
    useStore.getState().setUI({ status: `Exported ${done} clip(s)` });
  } catch (e) {
    useStore.getState().setUI({ status: (e as Error).name === 'AbortError' ? `Stopped after ${done} clip(s)` : `Export failed: ${(e as Error).message}` });
  } finally {
    exportAbort = null;
    useStore.setState({ ...saved, busy: null });
  }
}
