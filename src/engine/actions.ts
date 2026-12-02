/**
 * High-level editing operations used by the Beat Sync, Auto Edit and Captions panels.
 */
import { clipEnd, useStore } from '../store';
import type { BeatAnalysis, Clip, Marker, MediaItem, TransitionType } from '../types';
import { DEFAULT_EFFECTS } from '../types';
import { uid } from '../utils/id';
import { detectBeats } from './beats';
import { detectScenes } from './sceneDetect';
import { buildBeatEdit, findSpeechRanges, jumpCutClip, type CutPacing, type SourceOrder, type TransitionMode } from './autoEdit';
import { decodeToMono } from './audio';
import type { BeatOptions } from './beatDetect';

const busy = (label: string, progress = -1) => useStore.getState().setUI({ busy: { label, progress } });
const done = (status: string) => useStore.getState().setUI({ busy: null, status });

/** The clip that represents "the music": selected audio clip, else the first clip on an audio track. */
export function findMusicClip(): Clip | undefined {
  const s = useStore.getState();
  const audioTracks = new Set(s.tracks.filter((t) => t.kind === 'audio').map((t) => t.id));
  const sel = s.clips.find((c) => s.selection.includes(c.id) && audioTracks.has(c.trackId));
  if (sel) return sel;
  return s.clips.filter((c) => audioTracks.has(c.trackId)).sort((a, b) => a.start - b.start)[0];
}

export async function analyseMedia(media: MediaItem, opts: BeatOptions = {}): Promise<BeatAnalysis | null> {
  busy(`Detecting beats in ${media.name}…`);
  try {
    const analysis = await detectBeats(media.url, opts);
    useStore.getState().updateMedia(media.id, { analysis });
    done(`${media.name}: ${analysis.bpm} BPM, ${analysis.beats.length} beats`);
    return analysis;
  } catch (err) {
    done(`Beat detection failed: ${(err as Error).message}`);
    return null;
  }
}

/** Scale the tempo grid: factor 2 doubles beats (interpolate), 0.5 keeps every other beat. */
export function rescaleTempo(a: BeatAnalysis, factor: 2 | 0.5): BeatAnalysis {
  if (factor === 0.5) {
    const beats = a.beats.filter((_, i) => i % 2 === 0);
    const dset = new Set(a.downbeats);
    const downbeats = beats.filter((b) => dset.has(b));
    return { ...a, bpm: Math.round(a.bpm * 5) / 10, beats, downbeats: downbeats.length ? downbeats : beats.filter((_, i) => i % 4 === 0) };
  }
  const beats: number[] = [];
  for (let i = 0; i < a.beats.length; i++) {
    beats.push(a.beats[i]);
    if (i + 1 < a.beats.length) beats.push(Math.round(((a.beats[i] + a.beats[i + 1]) / 2) * 1000) / 1000);
  }
  return { ...a, bpm: Math.round(a.bpm * 20) / 10, beats, downbeats: a.downbeats.filter((_, i) => i % 2 === 0) };
}

/** Map an analysis of a clip's media into timeline-time markers. */
export function beatMarkersForClip(
  clip: Clip,
  a: BeatAnalysis,
  opts: { beats: boolean; downbeats: boolean; onsets: boolean; offsetMs: number; minOnsetStrength?: number },
): Marker[] {
  const toTl = (src: number) => clip.start + (src - clip.in) / clip.speed + opts.offsetMs / 1000;
  const inClip = (t: number) => t >= clip.start - 1e-3 && t <= clipEnd(clip) + 1e-3;
  const out: Marker[] = [];
  const down = new Set(a.downbeats);
  if (opts.beats || opts.downbeats) {
    for (const b of a.beats) {
      const isDown = down.has(b);
      if (!opts.beats && !isDown) continue;
      const t = toTl(b);
      if (inClip(t)) out.push({ id: uid('mk'), time: Math.round(t * 1000) / 1000, kind: isDown && opts.downbeats ? 'downbeat' : 'beat' });
    }
  }
  if (opts.onsets) {
    for (const o of a.onsets) {
      if (o.strength < (opts.minOnsetStrength ?? 0.5)) continue;
      const t = toTl(o.time);
      if (inClip(t)) out.push({ id: uid('mk'), time: Math.round(t * 1000) / 1000, kind: 'onset' });
    }
  }
  return out;
}

export function beatTimes(kind: 'beat' | 'downbeat' | 'any' = 'any'): number[] {
  const s = useStore.getState();
  return s.markers
    .filter((m) => (kind === 'any' ? m.kind === 'beat' || m.kind === 'downbeat' : kind === 'beat' ? m.kind === 'beat' || m.kind === 'downbeat' : m.kind === 'downbeat'))
    .map((m) => m.time)
    .sort((a, b) => a - b);
}

/** Split the given clips (and the pieces produced) at every time in `times`. Returns the number of cuts. */
function razorAll(clipIds: string[], times: number[]): number {
  const targets = new Set(clipIds);
  let clips = useStore.getState().clips;
  let count = 0;
  for (const t of times) {
    clips = clips.flatMap((c) => {
      if (!targets.has(c.id) || t <= c.start + 0.05 || t >= clipEnd(c) - 0.05) return [c];
      const left = t - c.start;
      const right: Clip = { ...c, id: uid('clip'), start: t, in: c.in + left * c.speed, duration: c.duration - left, transitionIn: undefined };
      targets.add(right.id);
      count++;
      return [{ ...c, duration: left }, right];
    });
  }
  useStore.setState({ clips });
  return count;
}

/** Razor the given clips at every Nth beat marker. */
export function cutOnBeats(clipIds: string[], everyN: number, downbeatsOnly: boolean) {
  const s = useStore.getState();
  const times = beatTimes(downbeatsOnly ? 'downbeat' : 'beat').filter((_, i) => i % everyN === 0);
  if (!times.length) return done('No beat markers — run beat detection and mark beats first.');
  s.checkpoint();
  const count = razorAll(clipIds, times);
  done(`Cut ${count} time(s) on the beat`);
}

/** Move existing cuts between adjacent clips to the nearest beat within `tolerance` seconds. */
export function snapCutsToBeats(tolerance: number, trackIds?: string[]) {
  const s = useStore.getState();
  const beats = beatTimes('any');
  if (!beats.length) return done('No beat markers — mark beats first.');
  const mediaById = new Map(s.media.map((m) => [m.id, m]));
  s.checkpoint();
  const clips = s.clips.map((c) => ({ ...c }));
  let moved = 0;
  const tracks = trackIds ?? s.tracks.filter((t) => t.kind === 'video').map((t) => t.id);
  for (const tr of tracks) {
    const list = clips.filter((c) => c.trackId === tr).sort((a, b) => a.start - b.start);
    for (let i = 0; i < list.length - 1; i++) {
      const a = list[i];
      const b = list[i + 1];
      const cut = clipEnd(a);
      if (Math.abs(cut - b.start) > 0.05) continue;
      const nearest = beats.reduce((best, x) => (Math.abs(x - cut) < Math.abs(best - cut) ? x : best), Infinity);
      const d = nearest - cut;
      if (!Number.isFinite(d) || Math.abs(d) > tolerance || Math.abs(d) < 1e-3) continue;
      const ma = mediaById.get(a.mediaId);
      const aSrcEnd = a.in + (a.duration + d) * a.speed;
      if (ma && ma.kind !== 'image' && aSrcEnd > ma.duration) continue;
      if (b.in + d * b.speed < 0 || b.duration - d < 0.1 || a.duration + d < 0.1) continue;
      a.duration += d;
      b.start += d;
      b.in += d * b.speed;
      b.duration -= d;
      moved++;
    }
  }
  useStore.setState({ clips });
  done(`Snapped ${moved} cut(s) to the beat`);
}

/** Apply a transition to every cut that lands on a beat (or downbeat). */
export function transitionsOnBeats(type: TransitionType | 'mixed', downbeatsOnly: boolean, beatsLength: number) {
  const s = useStore.getState();
  const beats = beatTimes(downbeatsOnly ? 'downbeat' : 'any');
  const all = beatTimes('any');
  const period = all.length > 1 ? (all[all.length - 1] - all[0]) / (all.length - 1) : 0.5;
  const mixed: TransitionType[] = ['zoomPunch', 'whipPan', 'dipToWhite', 'glitch', 'crossDissolve', 'spin'];
  const ids: { id: string; type: TransitionType; d: number }[] = [];
  const videoTracks = new Set(s.tracks.filter((t) => t.kind === 'video').map((t) => t.id));
  let k = 0;
  for (const c of s.clips) {
    if (!videoTracks.has(c.trackId)) continue;
    const prev = s.clips.find((p) => p.trackId === c.trackId && Math.abs(clipEnd(p) - c.start) < 0.05);
    if (!prev) continue;
    if (!beats.some((b) => Math.abs(b - c.start) < 0.04)) continue;
    const t = type === 'mixed' ? mixed[k++ % mixed.length] : type;
    const d = Math.min(period * beatsLength, c.duration * 0.8, prev.duration * 0.8);
    ids.push({ id: c.id, type: t, d });
  }
  if (!ids.length) return done('No cuts land on beats. Try "Snap cuts to beats" or "Cut on beats" first.');
  s.checkpoint();
  const map = new Map(ids.map((x) => [x.id, x]));
  useStore.setState({
    clips: s.clips.map((c) => (map.has(c.id) ? { ...c, transitionIn: { type: map.get(c.id)!.type, duration: Math.round(map.get(c.id)!.d * 1000) / 1000 } } : c)),
  });
  done(`Added ${ids.length} transition(s) on the beat`);
}

export async function sceneDetectMedia(m: MediaItem, sensitivity = 0.5) {
  busy(`Scene detection: ${m.name}`, 0);
  try {
    const res = await detectScenes(m.url, m.duration, (p) => busy(`Scene detection: ${m.name}`, p), { sensitivity });
    useStore.getState().updateMedia(m.id, { scenes: res.cuts, motion: res.motion, motionRate: res.rate, focus: res.focus });
    return res;
  } finally {
    useStore.getState().setUI({ busy: null });
  }
}

/** Premiere-style "Scene Edit Detection": razor selected clips at detected shot changes. */
export async function sceneEditDetect(clipIds: string[], sensitivity: number) {
  const s = useStore.getState();
  const targets = s.clips.filter((c) => clipIds.includes(c.id));
  const cutTimes: number[] = [];
  for (const c of targets) {
    const m = s.media.find((x) => x.id === c.mediaId);
    if (!m || m.kind !== 'video') continue;
    const res = await sceneDetectMedia(m, sensitivity);
    for (const sc of res.cuts) {
      const t = c.start + (sc - c.in) / c.speed;
      if (t > c.start + 0.1 && t < clipEnd(c) - 0.1) cutTimes.push(t);
    }
  }
  const st = useStore.getState();
  if (!cutTimes.length) return done('No scene changes found');
  st.checkpoint();
  razorAll(clipIds, cutTimes);
  done(`Scene Edit Detection: cut at ${cutTimes.length} shot change(s)`);
}

export async function removeSilence(clipIds: string[], opts: { thresholdDb: number; minSilence: number; padding: number }) {
  const s = useStore.getState();
  let total = 0;
  let removedSec = 0;
  for (const id of clipIds) {
    const clip = useStore.getState().clips.find((c) => c.id === id);
    if (!clip) continue;
    const m = s.media.find((x) => x.id === clip.mediaId);
    if (!m || !m.hasAudio) continue;
    busy(`Analysing speech in ${m.name}…`);
    const sr = 16000;
    const samples = await decodeToMono(m.url, sr);
    const keep = findSpeechRanges(samples, sr, opts);
    const pieces = jumpCutClip(clip, keep, () => uid('clip'));
    if (!pieces.length || (pieces.length === 1 && Math.abs(pieces[0].duration - clip.duration) < 0.05)) continue;
    removedSec += clip.duration - pieces.reduce((a, p) => a + p.duration, 0);
    useStore.getState().replaceClip(id, pieces, true);
    total += pieces.length - 1;
  }
  done(total ? `Removed ${removedSec.toFixed(1)}s of silence (${total} jump cut(s))` : 'No silences found with these settings');
}

export interface MontageOptions {
  musicMediaId: string;
  sourceIds: string[];
  pacing: CutPacing;
  order: SourceOrder;
  transition: TransitionType | 'mixed' | 'none';
  transitionMode: TransitionMode;
  maxLength: number; // seconds, 0 = full song
  beatFx: boolean;
  keepClipAudio: boolean;
  seed: number;
}

/** One-click auto edit: music on A1, beat-cut montage on V1, beat markers, optional beat FX. */
export async function autoMontage(o: MontageOptions) {
  const s = useStore.getState();
  const music = s.media.find((m) => m.id === o.musicMediaId);
  if (!music) return done('Pick a music track');
  const analysis = music.analysis ?? (await analyseMedia(music));
  if (!analysis) return;
  const sources = useStore.getState().media.filter((m) => o.sourceIds.includes(m.id) && (m.kind === 'video' || m.kind === 'image'));
  if (!sources.length) return done('Select at least one video or image to use');

  if (o.order === 'best') {
    for (const m of sources) if (m.kind === 'video' && !m.motion) await sceneDetectMedia(m, 0.5);
  }
  const fresh = useStore.getState().media;
  const autoSources = sources.map((m0) => {
    const m = fresh.find((x) => x.id === m0.id)!;
    return { mediaId: m.id, duration: m.duration, kind: m.kind as 'video' | 'image', scenes: m.scenes, motion: m.motion, motionRate: m.motionRate };
  });

  // Start the edit on the first downbeat so the first cut hits the bar.
  const firstDown = analysis.downbeats[0] ?? analysis.beats[0] ?? 0;
  const musicIn = firstDown > 0.05 && firstDown < 4 ? firstDown : 0;
  const songLen = music.duration - musicIn;
  const length = o.maxLength > 0 ? Math.min(o.maxLength, songLen) : songLen;
  // Round the end to the nearest downbeat for a clean ending.
  const downsTl = analysis.downbeats.map((b) => b - musicIn).filter((b) => b > 0);
  const endOnBar = downsTl.filter((b) => b <= length + 0.01).pop();
  const end = endOnBar && endOnBar > length * 0.75 ? endOnBar : length;

  busy('Building beat-synced edit…');
  const beatsTl = analysis.beats.map((b) => b - musicIn).filter((b) => b >= 0 && b <= end);
  const downbeatsTl = analysis.downbeats.map((b) => b - musicIn).filter((b) => b >= 0 && b <= end);
  const videoTrack = 'V1';
  const clips = buildBeatEdit({
    sources: autoSources,
    beats: beatsTl,
    downbeats: downbeatsTl,
    energy: analysis.energy,
    energyOffset: -musicIn,
    rangeStart: 0,
    rangeEnd: end,
    pacing: o.pacing,
    order: o.order,
    transition: o.transition,
    transitionMode: o.transitionMode,
    trackId: videoTrack,
    seed: o.seed,
    makeId: () => uid('clip'),
  }).map((c) => ({ ...c, volume: o.keepClipAudio ? 0.4 : 0 }));

  const musicClip: Clip = {
    id: uid('clip'),
    mediaId: music.id,
    trackId: 'A1',
    start: 0,
    in: musicIn,
    duration: end,
    speed: 1,
    volume: 1,
    effects: { ...DEFAULT_EFFECTS },
  };

  const st = useStore.getState();
  st.checkpoint();
  const markers = beatMarkersForClip(musicClip, analysis, { beats: true, downbeats: true, onsets: false, offsetMs: 0 });
  useStore.setState({
    clips: [...st.clips.filter((c) => c.trackId !== videoTrack && c.trackId !== 'A1'), ...clips, musicClip],
    markers: [...st.markers.filter((m) => m.kind === 'user'), ...markers].sort((a, b) => a.time - b.time),
    beatFx: o.beatFx ? { zoomPulse: 0.5, flash: 0.25, shake: 0 } : st.beatFx,
    selection: [],
    playhead: 0,
  });
  done(`Auto edit: ${clips.length} cuts on ${analysis.bpm} BPM over ${end.toFixed(1)}s`);
}

/** Delete whatever is selected: a transition, captions and/or clips. */
export function deleteSelection(ripple = false) {
  const s = useStore.getState();
  if (s.transitionSel) {
    s.setTransition([s.transitionSel], undefined);
    s.setUI({ transitionSel: null });
    return;
  }
  s.selection.filter((id) => s.captions.some((c) => c.id === id)).forEach((id) => s.removeCaption(id));
  s.deleteClips(
    s.selection.filter((id) => s.clips.some((c) => c.id === id)),
    ripple,
  );
}
